#include "Database.h"
#include "SqliteEncryption.h"

#include <cassert>

namespace watermelondb {

using platform::consoleError;
using platform::consoleLog;

Database::Database(jsi::Runtime *runtime, std::string path, bool usesExclusiveLocking, const std::string &passphrase,
                   bool allowUnencrypted, bool plaintextHeader, const std::string &commitDurability)
    : mutex_(), runtime_(runtime) {
    // Before the file is opened: a bad value must not leave a connection behind
    if (!commitDurability.empty() && commitDurability != "normal" && commitDurability != "full") {
        throw std::invalid_argument("commitDurability must be \"normal\" or \"full\", not \"" + commitDurability + "\"");
    }
    // Keyed (if at all) before anything below touches the file
    db_ = std::make_unique<SqliteDb>(path, passphrase, allowUnencrypted, plaintextHeader);

    std::string initSql = "";

    // NOTE: Android used to unconditionally force `pragma temp_store = memory` here to work
    // around large batches erroring out with an IO error (no temp store configured). That
    // forced all sort/index-rebuild/migration scratch space onto the heap instead of disk --
    // exactly the wrong tradeoff under memory pressure. Fixed at the root instead: Android's
    // `platform::initializeSqlite()` (DatabasePlatformAndroid.cpp) now sets
    // `sqlite3_temp_directory` to a real, app-sandboxed cache directory obtained via JNI, once,
    // before any connection is opened -- see plans/native-statement-cache-and-temp-store.md.
    // The pragma stays, but only as a fallback for the (expected-rare) case where that JNI
    // resolution failed at startup, so we never regress to the original "no temp store" error.
    #ifdef ANDROID
    if (!platform::hasNativeTempDirectory()) {
        initSql += "pragma temp_store = memory;";
    }
    #endif

    // Packaged WinAppSDK apps often cannot create WAL/SHM next to a URI memory
    // DB (cwd is not writable). Keep WAL for on-disk databases.
    #if defined(_WIN32)
    const bool isMemoryDb = path == ":memory:" || path.find("mode=memory") != std::string::npos;
    initSql += isMemoryDb ? "pragma journal_mode = MEMORY;" : "pragma journal_mode = WAL;";
    #else
    initSql += "pragma journal_mode = WAL;";
    #endif

    // set timeout before SQLITE_BUSY error is returned
    initSql += "pragma busy_timeout = 5000;";

    // SQLiteAdapter's commitDurability. Part of connectionSql_, so it holds from the first write and
    // again whenever the connection is reopened (a decrypt). Set explicitly, so leaving and
    // re-entering WAL during a re-key doesn't change it either.
    if (commitDurability == "full") {
        initSql += "pragma synchronous = FULL;";
        #if defined(__APPLE__)
        // On Apple platforms fsync() leaves the data in the drive's cache; F_FULLFSYNC flushes it
        initSql += "pragma fullfsync = on;";
        #endif
    } else if (commitDurability == "normal") {
        initSql += "pragma synchronous = NORMAL;";
    } else {
        // The default, unchanged: Apple's SQLite (and our build of it for encryption) uses NORMAL
        // in WAL mode (see NitromelonSqliteConfig.h)
        #ifdef ANDROID
        // NOTE: This was added in an attempt to fix mysterious `database disk image is malformed` issue when using
        // headless JS services
        // NOTE: This slows things down
        initSql += "pragma synchronous = FULL;";
        #endif
    }
    if (usesExclusiveLocking) {
        // this seems to fix the headless JS service issue but breaks if you have multiple readers
        initSql += "pragma locking_mode = EXCLUSIVE;";
    }

    connectionSql_ = initSql;
    executeMultiple(initSql);
}

void Database::destroy() {
    const std::lock_guard<std::mutex> lock(mutex_);

    if (isDestroyed_) {
        return;
    }
    isDestroyed_ = true;
    cachedStatements_.clear();
    db_->destroy();
}

Database::~Database() {
    destroy();
}

void Database::releaseMemory() {
    const std::lock_guard<std::mutex> lock(mutex_);
    // A failed re-key can leave the connection closed (null handle) without destroy()
    if (isDestroyed_ || !db_ || !db_->sqlite) {
        return;
    }
    // NOTE: sqlite3_db_release_memory's return value is a status code
    // (SQLITE_OK) in this vendored build, not a byte count -- unlike some
    // other memory-management APIs, it doesn't report how much it freed, so
    // this log can only say the call was made, not its effect.
    consoleLog("Releasing SQLite's internal memory (page cache, prepared statements) due to a memory-pressure signal");
    // Cached prepared statements hold memory too, and are cheap to prepare again. Safe here: every
    // use of a cached statement happens under mutex_, which we hold, so none is in use. The capacity
    // stays.
    cachedStatements_.clear();
    sqlite3_db_release_memory(db_->sqlite);
}

void Database::fitStatementCacheToSchema() {
    const std::lock_guard<std::mutex> lock(mutex_);
    fitStatementCacheToSchemaLocked();
}

void Database::fitStatementCacheToSchemaLocked() {
    if (isDestroyed_ || !db_) {
        return;
    }
    cachedStatements_.setCapacity(StatementCache::capacityForTables(StatementCache::countTables(db_->sqlite)));
}

bool Database::isEncrypted() {
    const std::lock_guard<std::mutex> lock(mutex_);
    return db_ && db_->isEncrypted;
}

bool Database::hasPlaintextHeader() {
    const std::lock_guard<std::mutex> lock(mutex_);
    return db_ && db_->hasPlaintextHeader;
}

void Database::changeEncryptionKey(const std::string &newPassphrase) {
    const std::lock_guard<std::mutex> lock(mutex_);
    if (isDestroyed_ || !db_) {
        throw std::runtime_error("Can't change the encryption key: the database is closed");
    }
    // The pager is rewritten, leaving WAL needs no statement in progress, and decrypting closes the
    // connection
    cachedStatements_.clear();
    bool reopened = false;
    auto reconfigureIfReopened = [&]() {
        if (reopened && db_->sqlite) {
            executeMultiple(connectionSql_);
        }
    };
    try {
        db_->changeEncryptionKey(newPassphrase, reopened, &rekeyProgress_);
    } catch (...) {
        reconfigureIfReopened();
        throw;
    }
    reconfigureIfReopened();
    consoleLog(newPassphrase.empty() ? "Decrypted the database" : "Changed the database's encryption key");
}

double Database::encryptionProgress() const {
    return rekeyProgress_.fraction();
}

bool Database::isCached(std::string cacheKey) {
    return cachedRecords_.find(cacheKey) != cachedRecords_.end();
}
void Database::markAsCached(std::string cacheKey) {
    cachedRecords_.insert(cacheKey);
}
void Database::removeFromCache(std::string cacheKey) {
    cachedRecords_.erase(cacheKey);
}

void Database::unsafeResetDatabase(const std::string &schema, int schemaVersion) {
    const std::lock_guard<std::mutex> lock(mutex_);

    // Reset in place, on the open connection. Don't delete and recreate the file instead: any other
    // connection to it would be left on the deleted file (see #172 for the Node adapter's version
    // of that bug).
    // NOTE: As of iOS 14, selecting tables from sqlite_master and deleting them does not work
    // They seem to be enabling "defensive" config. So we use another obscure method to clear the database
    // https://www.sqlite.org/c3ref/c_dbconfig_defensive.html#sqlitedbconfigresetdatabase

    if (sqlite3_db_config(openSqlite(), SQLITE_DBCONFIG_RESET_DATABASE, 1, 0) != SQLITE_OK) {
        throwSqliteError("Failed to enable reset database mode");
    }
    {
        // Reset mode must not outlive this VACUUM: if it throws, any later VACUUM on this
        // connection would wipe the database
        struct ResetModeOff {
            sqlite3 *sqlite;
            bool done = false;
            ~ResetModeOff() {
                if (!done) {
                    sqlite3_db_config(sqlite, SQLITE_DBCONFIG_RESET_DATABASE, 0, 0);
                }
            }
        } resetModeOff{openSqlite()};

        // NOTE: We can't VACUUM in a transaction
        executeMultiple("vacuum");

        if (sqlite3_db_config(openSqlite(), SQLITE_DBCONFIG_RESET_DATABASE, 0, 0) != SQLITE_OK) {
            throwSqliteError("Failed to disable reset database mode");
        }
        resetModeOff.done = true;
    }

    beginTransaction();
    try {
        // Reinitialize schema
        executeMultiple(schema);
        setUserVersion(schemaVersion);

        commit();
    } catch (const std::exception &ex) {
        rollback();
        throw;
    }
    // Only once the reset succeeded: after a failed one JS keeps its record caches, and the two
    // must stay in step (see Database.unsafeResetDatabase in src/Database/index.ts)
    cachedRecords_ = {};
    fitStatementCacheToSchemaLocked();
}

void Database::unsafeResetDatabase(jsi::String &schema, int schemaVersion) {
    unsafeResetDatabase(schema.utf8(getRt()), schemaVersion);
}

void Database::migrate(const std::string &migrationSql, int fromVersion, int toVersion) {
    const std::lock_guard<std::mutex> lock(mutex_);

    beginTransaction();
    try {
        assert(getUserVersionLocked() == fromVersion && "Incompatible migration set");

        executeMultiple(migrationSql);
        setUserVersion(toVersion);

        commit();
    } catch (const std::exception &ex) {
        rollback();
        throw;
    }
    fitStatementCacheToSchemaLocked();
}

void Database::migrate(jsi::String &migrationSql, int fromVersion, int toVersion) {
    migrate(migrationSql.utf8(getRt()), fromVersion, toVersion);
}

} // namespace watermelondb
