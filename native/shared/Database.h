#pragma once

#include <jsi/jsi.h>
#include <unordered_map>
#include <unordered_set>
#include <mutex>
#include <optional>
#include <stdexcept>
#include <string>
#include <variant>
#include <vector>
#include "NitromelonSqlite.h"

// FIXME: Make these paths consistent across platforms
#if __ANDROID__
#import <simdjson.h>
#elif defined(WIN32) || defined(_WIN32) || defined(__WIN32__) || defined(__NT__)
#include <simdjson.h>
#else
#include <simdjson/simdjson.h>
#endif

#include "Sqlite.h"
#include "StatementCache.h"
#include "DatabasePlatform.h"

using namespace facebook;

namespace watermelondb {

using SqliteValue = std::variant<std::nullptr_t, bool, double, std::string>;
using SqliteRow = std::unordered_map<std::string, SqliteValue>;
using SqliteFindResult = std::variant<std::nullptr_t, std::string, SqliteRow>;
using SqliteQueryRecord = std::variant<std::string, SqliteRow>;
using SqliteQueryAsArrayItem = std::variant<std::string, std::vector<SqliteValue>>;

// A SQLite call failed. `code` is sqlite3_extended_errcode() when it failed, so a caller can tell a
// full disk or a lock from a bug (see HybridNitromelonDatabase::setUpWithSchema).
class SqliteError : public std::runtime_error {
public:
    SqliteError(const std::string &message, int code) : std::runtime_error(message), code(code) {}
    const int code;
};

enum class SyncColumnType { String, Number, Boolean };
struct SyncColumn {
    int index;
    std::string name;
    SyncColumnType type;
    bool isOptional;
};
using SyncSchema = std::unordered_map<std::string, std::vector<SyncColumn>>;

struct SqliteBatchOperation {
    double cacheBehavior;
    std::optional<std::string> table;
    std::string sql;
    std::vector<std::vector<SqliteValue>> argBatches;
};

// A call on a database whose connection is closed (unsafeCloseConnection, or a runtime teardown).
// The database is fine; this object can't use it anymore.
class DatabaseClosedError : public std::runtime_error {
public:
    using std::runtime_error::runtime_error;
};

class Database : public jsi::HostObject {
public:
    // `passphrase` empty: not encrypted. Throws encryption::EncryptionError (see SqliteEncryption.h)
    // when the database can't be opened with it; the file is never changed then.
    // `plaintextHeader`: see SqliteDb.
    // `commitDurability`: SQLiteAdapter's option, "normal" or "full"; empty keeps the platform's
    // default. Throws std::invalid_argument for anything else.
    Database(jsi::Runtime *runtime, std::string path, bool usesExclusiveLocking, const std::string &passphrase = "",
             bool allowUnencrypted = false, bool plaintextHeader = false, const std::string &commitDurability = "");
    ~Database();
    void destroy();
    // Releases as much of SQLite's own internal heap memory as possible for this
    // connection (page cache, unused lookaside, etc.) via sqlite3_db_release_memory --
    // the per-connection API, always effective regardless of compile-time memory-
    // management flags (unlike the deprecated global sqlite3_release_memory(), which is
    // a no-op unless SQLITE_ENABLE_MEMORY_MANAGEMENT was set, which it isn't here).
    // Safe to call from any thread: this vendored SQLite is built SQLITE_THREADSAFE=1
    // (serialized -- see the sqlite3_threadsafe() assert in Sqlite.cpp), so this
    // serializes against the JS thread's normal query calls via SQLite's own internal
    // mutex, not just ours. Called from the native memory-alert path (see
    // HybridNitromelonDatabase::database()) in addition to (not instead of) the
    // JS-side WeakValueCache pruning that alert already triggers.
    void releaseMemory();

    // Sizes the prepared-statement cache for the current schema (see StatementCache). Called once
    // the schema is known: after initialize() finds an up-to-date database, and at the end of
    // unsafeResetDatabase() and migrate().
    void fitStatementCacheToSchema();

    jsi::Value find(jsi::String &tableName, jsi::String &id);
    jsi::Value query(jsi::String &tableName, jsi::String &sql, jsi::Array &arguments);
    jsi::Value queryAsArray(jsi::String &tableName, jsi::String &sql, jsi::Array &arguments);
    jsi::Array queryIds(jsi::String &sql, jsi::Array &arguments);
    jsi::Array unsafeQueryRaw(jsi::String &sql, jsi::Array &arguments);
    jsi::Value count(jsi::String &sql, jsi::Array &arguments);
    void batch(jsi::Array &operations);
    void batchJSON(jsi::String &&operationsJson);
    jsi::Value unsafeLoadFromSync(int jsonId, jsi::Object &schema, std::string preamble, std::string postamble);
    void unsafeResetDatabase(jsi::String &schema, int schemaVersion);
    jsi::Value getLocal(jsi::String &key);
    void executeMultiple(std::string sql);
    // executeMultiple() for callers outside Database: takes mutex_
    void lockAndExecuteMultiple(const std::string &sql);
    // SQLiteAdapter's storeWholeNumbersAsIntegers: bind whole numbers as INTEGER instead of REAL
    void setStoreWholeNumbersAsIntegers(bool enabled) { storeWholeNumbersAsIntegers_ = enabled; }

    SqliteFindResult find(const std::string &tableName, const std::string &id);
    std::vector<SqliteQueryRecord> query(const std::string &tableName, const std::string &sql, const std::vector<SqliteValue> &arguments);
    std::vector<SqliteQueryAsArrayItem> queryAsArray(const std::string &tableName, const std::string &sql, const std::vector<SqliteValue> &arguments);
    std::vector<std::string> queryIds(const std::string &sql, const std::vector<SqliteValue> &arguments);
    std::vector<SqliteRow> unsafeQueryRaw(const std::string &sql, const std::vector<SqliteValue> &arguments);
    // Like unsafeQueryRaw(), but positional: the first item is the column names, then one values
    // vector per row (no per-row maps). Empty when there are no rows.
    std::vector<std::vector<SqliteValue>> unsafeQueryRawAsArray(const std::string &sql, const std::vector<SqliteValue> &arguments);
    double count(const std::string &sql, const std::vector<SqliteValue> &arguments);
    void batch(const std::vector<SqliteBatchOperation> &operations);
    std::vector<std::string> destroyMatching(const std::string &table, const std::string &sql, const std::vector<SqliteValue> &args, bool permanently, bool isUnconditional);
    void batchJSON(const std::string &operationsJson);
    std::unordered_map<std::string, std::string> loadFromSync(int jsonId, const SyncSchema &schema, std::string preamble, std::string postamble);
    void unsafeResetDatabase(const std::string &schema, int schemaVersion);
    std::optional<std::string> getLocal(const std::string &key);
    void migrate(const std::string &migrationSql, int fromVersion, int toVersion);

    // Whether the open connection is encrypted (keyed), as opposed to what the file looked like
    bool isEncrypted();
    // Whether the database has a plaintext header (`encryption.plaintextHeader`) now
    bool hasPlaintextHeader();
    // Encrypts, re-keys or (empty passphrase) decrypts the database in place. Blocks every other call
    // (mutex_) until it's done, which can take seconds on a big database. Records are unchanged, so
    // cachedRecords_ stays valid. Throws encryption::EncryptionError; the old key stays then.
    void changeEncryptionKey(const std::string &newPassphrase);
    // How far a changeEncryptionKey() running on another thread has come: 0 to 1, or -1 when none
    // is. Doesn't wait for it (no mutex_), so JS can poll it meanwhile. See encryption::RekeyProgress.
    double encryptionProgress() const;

    // Both take mutex_: a runtime teardown may close the database from another thread meanwhile
    int getUserVersion();
    // Whether the database has any tables, indexes, views or triggers of its own (not SQLite's)
    bool hasUserObjects();
    void migrate(jsi::String &migrationSql, int fromVersion, int toVersion);

private:
    bool initialized_ = false;
    bool isDestroyed_ = false;
    bool storeWholeNumbersAsIntegers_ = false;
    std::mutex mutex_;
    jsi::Runtime *runtime_; // TODO: std::shared_ptr would be better than a raw pointer from the JS runtime
    // The connection's settings (journal mode, ...), applied again when decrypting reopens it
    std::string connectionSql_;
    std::unique_ptr<SqliteDb> db_;
    encryption::RekeyProgress rekeyProgress_;
    StatementCache cachedStatements_; // bounded, LRU-evicting -- see StatementCache.h
    std::unordered_set<std::string> cachedRecords_;

    // The open connection. Throws once destroy() closed it: the HybridObject can still point at a
    // Database that a runtime teardown destroyed (platform::onDestroy), and a closed handle must
    // never reach SQLite. Call with mutex_ held.
    sqlite3 *openSqlite();
    int getUserVersionLocked();

    jsi::Runtime &getRt();
    jsi::JSError dbError(std::string description);
    std::string sqliteErrorMessage(std::string description);
    [[noreturn]] void throwSqliteError(std::string description);

    void fitStatementCacheToSchemaLocked();
    sqlite3_stmt* prepareQuery(std::string sql);
    void bindArgs(sqlite3_stmt *statement, jsi::Array &arguments);
    void bindArgs(sqlite3_stmt *statement, const std::vector<SqliteValue> &arguments);
    std::string bindArgsAndReturnId(sqlite3_stmt *statement, simdjson::ondemand::array &args);
    SqliteStatement executeQuery(std::string sql, jsi::Array &arguments);
    SqliteStatement executeQuery(std::string sql, const std::vector<SqliteValue> &arguments);
    void executeUpdate(sqlite3_stmt *statement);
    void executeUpdate(std::string sql, jsi::Array &arguments);
    void executeUpdate(std::string sql, const std::vector<SqliteValue> &args);
    void executeUpdate(std::string sql);
    void getRow(sqlite3_stmt *stmt);
    bool getNextRowOrTrue(sqlite3_stmt *stmt);
    SqliteValue columnValue(sqlite3_stmt *statement, int i);
    SqliteRow resultRow(sqlite3_stmt *statement);
    std::vector<SqliteValue> resultValues(sqlite3_stmt *statement);
    std::vector<std::string> resultColumnNames(sqlite3_stmt *statement);
    jsi::Object resultDictionary(sqlite3_stmt *statement);
    jsi::Array resultArray(sqlite3_stmt *statement);
    jsi::Array resultColumns(sqlite3_stmt *statement);
    jsi::Array arrayFromStd(std::vector<jsi::Value> &vector);
    jsi::Value sqliteValueToJsi(const SqliteValue &value);
    jsi::Object sqliteRowToJsi(const SqliteRow &row);

    void beginTransaction();
    void commit();
    void rollback();

    void setUserVersion(int newVersion);

    bool isCached(std::string cacheKey);
    void markAsCached(std::string cacheKey);
    void removeFromCache(std::string cacheKey);
};

inline std::string cacheKey(std::string tableName, std::string recordId) {
    return tableName + "$" + recordId; // NOTE: safe as long as table names cannot contain $ sign
}

} // namespace watermelondb
