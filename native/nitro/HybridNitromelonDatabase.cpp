#include "HybridNitromelonDatabase.hpp"

#include <algorithm>

#include "DatabasePlatform.h"

#include <NitroModules/AnyMap.hpp>
#include <cassert>
#include <stdexcept>
#include <type_traits>
#include <unordered_set>

namespace margelo::nitro::watermelondb {

using ::watermelondb::SqliteBatchOperation;
using ::watermelondb::SqliteQueryRecord;
using ::watermelondb::SqliteRow;
using ::watermelondb::SqliteValue;
using ::watermelondb::SyncColumn;
using ::watermelondb::SyncColumnType;
using ::watermelondb::SyncSchema;
using ::watermelondb::platform::consoleError;
using ::watermelondb::platform::consoleLog;

using NitroSqliteValue = std::variant<nitro::NullType, bool, std::string, double>;

namespace {

SqliteValue toSqliteValue(const NitroSqliteValue& value) {
  return std::visit(
      [](auto&& v) -> SqliteValue {
        using T = std::decay_t<decltype(v)>;
        if constexpr (std::is_same_v<T, nitro::NullType>) {
          return nullptr;
        } else {
          return v;
        }
      },
      value);
}

std::vector<SqliteValue> toSqliteArgs(const std::vector<NitroSqliteValue>& args) {
  std::vector<SqliteValue> sqliteArgs;
  sqliteArgs.reserve(args.size());
  for (const auto& arg : args) {
    sqliteArgs.push_back(toSqliteValue(arg));
  }
  return sqliteArgs;
}

NitroSqliteValue toNitroValue(const SqliteValue& value) {
  return std::visit(
      [](auto&& v) -> NitroSqliteValue {
        using T = std::decay_t<decltype(v)>;
        if constexpr (std::is_same_v<T, std::nullptr_t>) {
          return nitro::null;
        } else {
          return v;
        }
      },
      value);
}

std::shared_ptr<AnyMap> rowToAnyMap(const SqliteRow& row) {
  auto map = AnyMap::make(row.size());
  for (const auto& entry : row) {
    std::visit(
        [&](auto&& v) {
          using T = std::decay_t<decltype(v)>;
          if constexpr (std::is_same_v<T, std::nullptr_t>) {
            map->setNull(entry.first);
          } else if constexpr (std::is_same_v<T, bool>) {
            map->setBoolean(entry.first, v);
          } else if constexpr (std::is_same_v<T, double>) {
            map->setDouble(entry.first, v);
          } else {
            map->setString(entry.first, v);
          }
        },
        entry.second);
  }
  return map;
}

std::variant<std::string, std::shared_ptr<AnyMap>> toCachedRecord(const SqliteQueryRecord& record) {
  if (std::holds_alternative<std::string>(record)) {
    return std::get<std::string>(record);
  }
  return rowToAnyMap(std::get<SqliteRow>(record));
}

std::string anyValueToString(const AnyValue& value, const std::string& field) {
  if (std::holds_alternative<std::string>(value)) {
    return std::get<std::string>(value);
  }
  throw std::runtime_error("Expected string for " + field);
}

SyncSchema schemaFromAnyMap(const std::shared_ptr<AnyMap>& schema) {
  if (!schema || !schema->isObject("tables")) {
    throw std::runtime_error("schema.tables must be an object");
  }

  SyncSchema tables;
  const AnyObject tablesObj = schema->getObject("tables");
  for (const auto& tableEntry : tablesObj) {
    if (!std::holds_alternative<AnyObject>(tableEntry.second)) {
      continue;
    }
    const auto& tableObj = std::get<AnyObject>(tableEntry.second);
    auto columnArrayIt = tableObj.find("columnArray");
    if (columnArrayIt == tableObj.end() || !std::holds_alternative<AnyArray>(columnArrayIt->second)) {
      continue;
    }

    const auto& columnArray = std::get<AnyArray>(columnArrayIt->second);
    std::vector<SyncColumn> columns;
    columns.reserve(columnArray.size());
    for (size_t i = 0; i < columnArray.size(); i++) {
      if (!std::holds_alternative<AnyObject>(columnArray[i])) {
        continue;
      }
      const auto& columnObj = std::get<AnyObject>(columnArray[i]);
      auto nameIt = columnObj.find("name");
      auto typeIt = columnObj.find("type");
      if (nameIt == columnObj.end() || typeIt == columnObj.end()) {
        throw std::runtime_error("Invalid column schema");
      }

      SyncColumn column;
      column.index = static_cast<int>(i);
      column.name = anyValueToString(nameIt->second, "column.name");
      auto typeStr = anyValueToString(typeIt->second, "column.type");
      if (typeStr == "number") {
        column.type = SyncColumnType::Number;
      } else if (typeStr == "boolean") {
        column.type = SyncColumnType::Boolean;
      } else if (typeStr == "string") {
        column.type = SyncColumnType::String;
      } else {
        throw std::runtime_error("invalid column type in schema");
      }
      auto optionalIt = columnObj.find("isOptional");
      column.isOptional = optionalIt != columnObj.end() && std::holds_alternative<bool>(optionalIt->second) &&
                          std::get<bool>(optionalIt->second);
      columns.push_back(std::move(column));
    }
    tables[tableEntry.first] = std::move(columns);
  }
  return tables;
}

std::vector<SqliteValue> jsiToSqliteArgs(jsi::Runtime& runtime, const jsi::Value& value) {
  jsi::Array array = value.asObject(runtime).asArray(runtime);
  size_t length = array.size(runtime);
  std::vector<SqliteValue> args;
  args.reserve(length);
  for (size_t i = 0; i < length; i++) {
    jsi::Value arg = array.getValueAtIndex(runtime, i);
    if (arg.isNull() || arg.isUndefined()) {
      args.emplace_back(nullptr);
    } else if (arg.isString()) {
      args.emplace_back(arg.getString(runtime).utf8(runtime));
    } else if (arg.isNumber()) {
      args.emplace_back(arg.getNumber());
    } else if (arg.isBool()) {
      args.emplace_back(arg.getBool());
    } else {
      throw jsi::JSError(runtime, "Invalid argument type for query");
    }
  }
  return args;
}

jsi::Value sqliteValueToJsi(jsi::Runtime& runtime, const SqliteValue& value) {
  return std::visit(
      [&](auto&& v) -> jsi::Value {
        using T = std::decay_t<decltype(v)>;
        if constexpr (std::is_same_v<T, std::nullptr_t>) {
          return jsi::Value::null();
        } else if constexpr (std::is_same_v<T, std::string>) {
          return jsi::String::createFromUtf8(runtime, v);
        } else {
          return jsi::Value(v);
        }
      },
      value);
}

// Turns positional rows into jsi::Objects. PropNameIDs are created once per query. If a column
// name repeats (raw SQL selecting `a.id, b.id`), the first one wins, same as Database::resultRow().
class RowObjectBuilder {
public:
  RowObjectBuilder(jsi::Runtime& runtime, const std::vector<SqliteValue>& columnNames) : runtime_(runtime) {
    std::unordered_set<std::string> seen;
    for (size_t i = 0; i < columnNames.size(); i++) {
      const auto& name = std::get<std::string>(columnNames[i]);
      if (seen.insert(name).second) {
        columns_.emplace_back(i, jsi::PropNameID::forUtf8(runtime_, name));
      }
    }
  }

  jsi::Object build(const std::vector<SqliteValue>& values) {
    jsi::Object object(runtime_);
    for (const auto& [index, name] : columns_) {
      object.setProperty(runtime_, name, sqliteValueToJsi(runtime_, values[index]));
    }
    return object;
  }

private:
  jsi::Runtime& runtime_;
  std::vector<std::pair<size_t, jsi::PropNameID>> columns_;
};

// Errors from opening, setting up, migrating, resetting and writing start with a code in brackets,
// which JS puts on error.code (see withErrorCode in src/adapters/sqlite/makeDispatcher/index.native.ts),
// so an app can tell a full disk or a lock (try again later) from a damaged file (reset).
const char* sqliteErrorCode(int extendedCode) {
  switch (extendedCode & 0xff) {
    case SQLITE_FULL:
      return "database_full";
    case SQLITE_BUSY:
      return "database_busy";
    case SQLITE_IOERR:
      return "database_io";
    case SQLITE_CORRUPT:
    case SQLITE_NOTADB:
      return "database_corrupt";
    default:
      return "database_error";
  }
}

// Called from a catch block. Rethrows the current exception with a code in front, and logs it.
// An error that already has a code (encryption) is rethrown as it is. With onlySqliteErrors (opening
// and writing), so is any error SQLite didn't report (a malformed batch or sync payload, a refused
// set-up): resetting the database wouldn't fix those. So is a constraint failure: the data broke a
// rule, the database is fine. In a set-up, migration or reset it's a broken set-up: database_error.
[[noreturn]] void rethrowWithErrorCode(const std::string& description, bool onlySqliteErrors = false) {
  try {
    throw;
  } catch (const ::watermelondb::encryption::EncryptionError&) {
    throw;
  } catch (const ::watermelondb::DatabaseClosedError&) {
    // Nothing was done to a closed database: it keeps its own error, not a database_* code
    throw;
  } catch (const ::watermelondb::SqliteError& ex) {
    if (onlySqliteErrors && (ex.code & 0xff) == SQLITE_CONSTRAINT) {
      throw;
    }
    consoleError(description + " - " + ex.what());
    throw std::runtime_error("[" + std::string(sqliteErrorCode(ex.code)) + "] " + description + " - " + ex.what());
  } catch (const std::exception& ex) {
    if (onlySqliteErrors) {
      throw;
    }
    consoleError(description + " - " + ex.what());
    throw std::runtime_error("[database_error] " + description + " - " + ex.what());
  }
}

// Runs a write and gives the errors SQLite reports a code (see rethrowWithErrorCode)
template <typename Action>
auto withSqliteErrorCode(const std::string& description, Action&& action) -> decltype(action()) {
  try {
    return action();
  } catch (const std::exception&) {
    rethrowWithErrorCode(description, true);
  }
}

constexpr const char* kWriteFailed = "Failed to write to the database";

} // namespace

void HybridNitromelonDatabase::loadHybridMethods() {
  HybridNitromelonDatabaseSpec::loadHybridMethods();
  registerHybrids(this, [](Prototype& prototype) {
    prototype.registerRawHybridMethod("queryJSI", 3, &HybridNitromelonDatabase::queryJSI);
    prototype.registerRawHybridMethod("unsafeQueryRawJSI", 2, &HybridNitromelonDatabase::unsafeQueryRawJSI);
    prototype.registerRawHybridMethod("batchJSI", 1, &HybridNitromelonDatabase::batchJSI);
    prototype.registerRawHybridMethod("setStoreWholeNumbersAsIntegers", 1,
                                      &HybridNitromelonDatabase::setStoreWholeNumbersAsIntegers);
    prototype.registerRawHybridMethod("setCommitDurability", 1, &HybridNitromelonDatabase::setCommitDurability);
  });
}

// Rows are read into compact positional C++ vectors first, then converted in one tight loop into
// an array of known size. Building jsi::Objects while stepping SQLite, and keeping every row as a
// pending jsi::Value until the row count is known, measured several times slower on Hermes for
// 50k-row results (each pending jsi::Value is a GC root).
jsi::Value HybridNitromelonDatabase::queryJSI(jsi::Runtime& runtime, const jsi::Value&, const jsi::Value* args,
                                              size_t count) {
  assert(initialized_);
  if (count != 3) {
    throw jsi::JSError(runtime, "queryJSI(tableName, sql, args) expects 3 arguments");
  }
  auto tableName = args[0].asString(runtime).utf8(runtime);
  auto sql = args[1].asString(runtime).utf8(runtime);
  auto items = database().queryAsArray(tableName, sql, jsiToSqliteArgs(runtime, args[2]));
  if (items.empty()) {
    return jsi::Array(runtime, 0);
  }

  // items[0] is the column names, then either a cached record's id or a row's values
  RowObjectBuilder builder(runtime, std::get<std::vector<SqliteValue>>(items[0]));
  jsi::Array records(runtime, items.size() - 1);
  for (size_t i = 1; i < items.size(); i++) {
    if (std::holds_alternative<std::string>(items[i])) {
      records.setValueAtIndex(runtime, i - 1, jsi::String::createFromUtf8(runtime, std::get<std::string>(items[i])));
    } else {
      records.setValueAtIndex(runtime, i - 1, builder.build(std::get<std::vector<SqliteValue>>(items[i])));
    }
  }
  return records;
}

jsi::Value HybridNitromelonDatabase::unsafeQueryRawJSI(jsi::Runtime& runtime, const jsi::Value&, const jsi::Value* args,
                                                       size_t count) {
  assert(initialized_);
  if (count != 2) {
    throw jsi::JSError(runtime, "unsafeQueryRawJSI(sql, args) expects 2 arguments");
  }
  auto sql = args[0].asString(runtime).utf8(runtime);
  auto rows = database().unsafeQueryRawAsArray(sql, jsiToSqliteArgs(runtime, args[1]));
  if (rows.empty()) {
    return jsi::Array(runtime, 0);
  }

  RowObjectBuilder builder(runtime, rows[0]);
  jsi::Array result(runtime, rows.size() - 1);
  for (size_t i = 1; i < rows.size(); i++) {
    result.setValueAtIndex(runtime, i - 1, builder.build(rows[i]));
  }
  return result;
}

// SQLiteAdapter's storeWholeNumbersAsIntegers (see bindNumber in Database-sqlite.cpp). JS calls it
// right after createAdapter, before anything is written.
jsi::Value HybridNitromelonDatabase::setStoreWholeNumbersAsIntegers(jsi::Runtime& runtime, const jsi::Value&,
                                                                    const jsi::Value* args, size_t count) {
  if (count != 1 || !args[0].isBool()) {
    throw jsi::JSError(runtime, "setStoreWholeNumbersAsIntegers(enabled) expects 1 boolean argument");
  }
  // Doesn't open the database: opening can fail (a wrong passphrase), and that has to surface from
  // initialize(), where SQLiteAdapter reports setup errors, not from the adapter's constructor
  storeWholeNumbersAsIntegers_ = args[0].getBool();
  if (db_) {
    db_->setStoreWholeNumbersAsIntegers(storeWholeNumbersAsIntegers_);
  }
  return jsi::Value::undefined();
}

// SQLiteAdapter's commitDurability. JS calls it right after createAdapter: the pragmas are part of
// the connection's set-up (Database::connectionSql_), so they must be known before it opens.
jsi::Value HybridNitromelonDatabase::setCommitDurability(jsi::Runtime& runtime, const jsi::Value&,
                                                         const jsi::Value* args, size_t count) {
  if (count != 1 || !args[0].isString()) {
    throw jsi::JSError(runtime, "setCommitDurability(mode) expects 1 string argument");
  }
  auto mode = args[0].getString(runtime).utf8(runtime);
  if (mode != "normal" && mode != "full") {
    throw jsi::JSError(runtime, "setCommitDurability(mode): mode must be \"normal\" or \"full\", not \"" + mode + "\"");
  }
  if (db_) {
    throw jsi::JSError(runtime, "setCommitDurability() must be called before the database is opened (before any other call)");
  }
  commitDurability_ = mode;
  return jsi::Value::undefined();
}

// Reads the encoded batch (see encodeBatch: [cacheBehavior, table | null, sql, argBatches][]) straight
// from the JS arrays. The alternatives both cost more on Hermes: batchJSON needs a JSON.stringify of
// the whole batch on the JS thread, and those large one-off strings fragment Hermes' old generation
// (after a 50k-record sync, a fetch of every record spent ~2 s promoting objects into the
// fragmented heap). Nitro's typed batch() converts every argument into a variant and then copies it
// again.
jsi::Value HybridNitromelonDatabase::batchJSI(jsi::Runtime& runtime, const jsi::Value&, const jsi::Value* args,
                                              size_t count) {
  assert(initialized_);
  if (count != 1) {
    throw jsi::JSError(runtime, "batchJSI(operations) expects 1 argument");
  }
  jsi::Array operations = args[0].asObject(runtime).asArray(runtime);
  size_t operationsCount = operations.size(runtime);
  std::vector<SqliteBatchOperation> cppOps;
  cppOps.reserve(operationsCount);
  for (size_t i = 0; i < operationsCount; i++) {
    jsi::Array operation = operations.getValueAtIndex(runtime, i).asObject(runtime).asArray(runtime);
    SqliteBatchOperation cppOp;
    cppOp.cacheBehavior = operation.getValueAtIndex(runtime, 0).asNumber();
    jsi::Value table = operation.getValueAtIndex(runtime, 1);
    if (table.isString()) {
      cppOp.table = table.getString(runtime).utf8(runtime);
    }
    cppOp.sql = operation.getValueAtIndex(runtime, 2).asString(runtime).utf8(runtime);
    jsi::Array argBatches = operation.getValueAtIndex(runtime, 3).asObject(runtime).asArray(runtime);
    size_t argBatchesCount = argBatches.size(runtime);
    cppOp.argBatches.reserve(argBatchesCount);
    for (size_t j = 0; j < argBatchesCount; j++) {
      cppOp.argBatches.push_back(jsiToSqliteArgs(runtime, argBatches.getValueAtIndex(runtime, j)));
    }
    cppOps.push_back(std::move(cppOp));
  }
  withSqliteErrorCode(kWriteFailed, [&] { database().batch(cppOps); });
  return jsi::Value::undefined();
}

HybridNitromelonDatabase::HybridNitromelonDatabase(std::string dbName, bool usesExclusiveLocking)
    : HybridObject(TAG), dbName_(std::move(dbName)), usesExclusiveLocking_(usesExclusiveLocking) {}

::watermelondb::Database& HybridNitromelonDatabase::database() {
  ClosedBy closedBy = closed_.load();
  if (closedBy != ClosedBy::Open) {
    // Closing is final for this object: never reopen the file behind the caller's back. A new
    // adapter (a new HybridNitromelonDatabase) for the same name opens it again.
    throw ::watermelondb::DatabaseClosedError("The database \"" + dbName_ + "\" connection was closed (" +
                             (closedBy == ClosedBy::UnsafeClose ? "unsafeCloseConnection"
                                                                : "the React Native runtime was torn down") +
                             "). Create a new adapter to open it again.");
  }
  if (!db_) {
    // Throws if it can't be opened with passphrase_ (wrong key, ...). db_ stays empty then, so the
    // next call tries again and gets the same error: nothing works on a database that didn't open.
    auto opened = std::make_shared<::watermelondb::Database>(nullptr, dbName_, usesExclusiveLocking_, passphrase_,
                                                             allowUnencrypted_, plaintextHeader_, commitDurability_);
    {
      // The memory alert below reads db_ from another thread (see dbMutex_)
      std::lock_guard<std::mutex> lock(dbMutex_);
      db_ = opened;
    }
    // Not needed after opening: don't keep the key around longer than necessary
    std::fill(passphrase_.begin(), passphrase_.end(), '\0');
    passphrase_.clear();
    db_->setStoreWholeNumbersAsIntegers(storeWholeNumbersAsIntegers_);
    // Through this object, not the Database alone: it must also refuse every later call (closed_)
    std::weak_ptr<HybridObject> weakSelfForDestroy = weak_from_this();
    ::watermelondb::platform::onDestroy([weakSelfForDestroy]() {
      if (auto self = weakSelfForDestroy.lock()) {
        if (auto hybridDatabase = self->shared_cast<HybridNitromelonDatabase>()) {
          hybridDatabase->closeForRuntimeTeardown();
        }
      }
    });

    // weak_from_this() returns weak_ptr<HybridObject> (the shared base --
    // see NitroModules/HybridObject.hpp), so the locked pointer is recovered
    // back to this concrete type via HybridObject::shared_cast<Derived>()
    // (Nitro's own helper for this exact pattern, HybridObject.hpp:73-76 --
    // a plain static_cast is ill-formed here since HybridObject is a virtual
    // base in Nitro's hierarchy). A memory alert firing after this
    // HybridObject is gone is then a safe no-op instead of a use-after-free.
    std::weak_ptr<HybridObject> weakSelf = weak_from_this();
    ::watermelondb::platform::onMemoryAlert([weakSelf]() {
      if (auto self = weakSelf.lock()) {
        auto hybridDatabase = self->shared_cast<HybridNitromelonDatabase>();
        if (!hybridDatabase) {
          return;
        }
        consoleLog("Memory-pressure alert received: releasing SQLite memory and notifying JS-side caches");
        // Release SQLite's own internal memory (page cache, etc.) directly, in
        // addition to (not instead of) the JS-side WeakValueCache pruning the
        // callback below triggers -- see Database::releaseMemory() and
        // plans/native-statement-cache-and-temp-store.md. This previously did
        // nothing at the SQLite layer: the alert only ever reached JS-side
        // caches, leaving SQLite's own page cache unreclaimed under real
        // memory pressure (iOS's didReceiveMemoryWarningNotification).
        // A copy, under dbMutex_: unsafeClose() may release db_ meanwhile (releaseMemory() is a
        // no-op once closed)
        std::shared_ptr<::watermelondb::Database> db;
        {
          std::lock_guard<std::mutex> lock(hybridDatabase->dbMutex_);
          db = hybridDatabase->db_;
        }
        if (db) {
          db->releaseMemory();
        }
        if (hybridDatabase->memoryWarningCallback_) {
          hybridDatabase->memoryWarningCallback_();
        }
      }
    });
  }
  return *db_;
}

void HybridNitromelonDatabase::onMemoryWarning(const std::function<void()>& callback) {
  memoryWarningCallback_ = callback;
}

void HybridNitromelonDatabase::setEncryption(const std::string& passphrase, bool allowUnencrypted,
                                             bool plaintextHeader) {
  if (db_) {
    throw std::runtime_error("setEncryption() must be called before the database is opened (before any other call)");
  }
  passphrase_ = passphrase;
  allowUnencrypted_ = allowUnencrypted;
  plaintextHeader_ = plaintextHeader;
}

bool HybridNitromelonDatabase::isEncrypted() {
  return database().isEncrypted();
}

bool HybridNitromelonDatabase::hasPlaintextHeader() {
  return database().hasPlaintextHeader();
}

std::shared_ptr<Promise<void>> HybridNitromelonDatabase::changeEncryptionKey(const std::string& newPassphrase) {
  if (!initialized_) {
    throw std::runtime_error("changeEncryptionKey() needs a database that's set up");
  }
  database();
  // The background thread keeps the connection alive even if this object goes away meanwhile
  std::shared_ptr<::watermelondb::Database> db = db_;
  return Promise<void>::async([db, newPassphrase]() { db->changeEncryptionKey(newPassphrase); });
}

double HybridNitromelonDatabase::encryptionProgress() {
  // Never opens the database (or waits for it): a re-key only runs on one that's open
  return db_ ? db_->encryptionProgress() : -1;
}

// The first call opens the database (see database()). Its own refusal below keeps its message
NitromelonInitializeResult HybridNitromelonDatabase::initialize(const std::string& dbName, double expectedVersion) try {
  int databaseVersion = database().getUserVersion();
  int expected = static_cast<int>(expectedVersion);

  if (databaseVersion == expected) {
    database().fitStatementCacheToSchema();
    initialized_ = true;
    return NitromelonInitializeResult("ok", std::nullopt);
  }
  if (databaseVersion == 0) {
    // Version 0 normally means a new, empty database. One with tables wasn't set up by NitromelonDB,
    // or its header is damaged: setting it up from scratch would silently delete them. Refuse, and
    // leave it to the app (database.unsafeResetDatabase() sets it up). Same as
    // src/adapters/sqlite/tablesWithoutVersion.ts.
    if (database().hasUserObjects()) {
      throw std::runtime_error(
          "The database \"" + dbName +
          "\" has tables but no schema version (PRAGMA user_version is 0), so it wasn't set up by NitromelonDB, "
          "or its file header is damaged. Setting it up as a new database would delete those tables, so "
          "NitromelonDB won't do it on its own. To delete them and start over, call database.unsafeResetDatabase().");
    }
    return NitromelonInitializeResult("schema_needed", std::nullopt);
  }
  if (databaseVersion < expected) {
    return NitromelonInitializeResult("migrations_needed", static_cast<double>(databaseVersion));
  }
  consoleLog("Database has newer version (" + std::to_string(databaseVersion) + ") than what the app supports (" +
             std::to_string(expected) + "). Will reset database.");
  return NitromelonInitializeResult("schema_needed", std::nullopt);
} catch (const std::exception&) {
  rethrowWithErrorCode("Failed to open the database", true);
}

void HybridNitromelonDatabase::setUpWithSchema(const std::string&, const std::string& schema, double schemaVersion) {
  // Throws, never crashes: a failure leaves either the database as it was, or an empty one with
  // user_version 0 that the next initialize() sets up as new. initialized_ stays false.
  try {
    database().unsafeResetDatabase(schema, static_cast<int>(schemaVersion));
  } catch (const std::exception&) {
    rethrowWithErrorCode("Failed to set up the database correctly");
  }
  initialized_ = true;
}

void HybridNitromelonDatabase::setUpWithMigrations(const std::string&, const std::string& migrationSchema, double fromVersion,
                                                   double toVersion) {
  try {
    database().migrate(migrationSchema, static_cast<int>(fromVersion), static_cast<int>(toVersion));
  } catch (const std::exception&) {
    rethrowWithErrorCode("Failed to migrate the database correctly");
  }
  initialized_ = true;
}

std::variant<nitro::NullType, std::string, std::shared_ptr<AnyMap>>
HybridNitromelonDatabase::find(const std::string& tableName, const std::string& id) {
  assert(initialized_);
  auto result = database().find(tableName, id);
  if (std::holds_alternative<std::nullptr_t>(result)) {
    return nitro::null;
  }
  if (std::holds_alternative<std::string>(result)) {
    return std::get<std::string>(result);
  }
  return rowToAnyMap(std::get<SqliteRow>(result));
}

std::vector<std::variant<std::string, std::shared_ptr<AnyMap>>>
HybridNitromelonDatabase::query(const std::string& tableName, const std::string& sql,
                                const std::vector<NitroSqliteValue>& args) {
  assert(initialized_);
  auto records = database().query(tableName, sql, toSqliteArgs(args));
  std::vector<std::variant<std::string, std::shared_ptr<AnyMap>>> results;
  results.reserve(records.size());
  for (const auto& record : records) {
    results.push_back(toCachedRecord(record));
  }
  return results;
}

std::vector<std::variant<std::string, std::vector<NitroSqliteValue>>>
HybridNitromelonDatabase::queryAsArray(const std::string& tableName, const std::string& sql,
                                       const std::vector<NitroSqliteValue>& args) {
  assert(initialized_);
  auto items = database().queryAsArray(tableName, sql, toSqliteArgs(args));
  std::vector<std::variant<std::string, std::vector<NitroSqliteValue>>> results;
  results.reserve(items.size());
  for (const auto& item : items) {
    if (std::holds_alternative<std::string>(item)) {
      results.emplace_back(std::get<std::string>(item));
    } else {
      const auto& values = std::get<std::vector<SqliteValue>>(item);
      std::vector<NitroSqliteValue> nitroValues;
      nitroValues.reserve(values.size());
      for (const auto& value : values) {
        nitroValues.push_back(toNitroValue(value));
      }
      results.emplace_back(std::move(nitroValues));
    }
  }
  return results;
}

std::vector<std::string> HybridNitromelonDatabase::queryIds(const std::string& sql, const std::vector<NitroSqliteValue>& args) {
  assert(initialized_);
  return database().queryIds(sql, toSqliteArgs(args));
}

std::vector<std::shared_ptr<AnyMap>> HybridNitromelonDatabase::unsafeQueryRaw(const std::string& sql,
                                                                             const std::vector<NitroSqliteValue>& args) {
  assert(initialized_);
  auto rows = database().unsafeQueryRaw(sql, toSqliteArgs(args));
  std::vector<std::shared_ptr<AnyMap>> results;
  results.reserve(rows.size());
  for (const auto& row : rows) {
    results.push_back(rowToAnyMap(row));
  }
  return results;
}

double HybridNitromelonDatabase::count(const std::string& sql, const std::vector<NitroSqliteValue>& args) {
  assert(initialized_);
  return database().count(sql, toSqliteArgs(args));
}

void HybridNitromelonDatabase::batch(
    const std::vector<std::tuple<double, std::optional<std::variant<nitro::NullType, std::string>>, std::string,
                                 std::vector<std::vector<NitroSqliteValue>>>>& operations) {
  assert(initialized_);
  std::vector<SqliteBatchOperation> cppOps;
  cppOps.reserve(operations.size());
  for (const auto& operation : operations) {
    SqliteBatchOperation cppOp;
    cppOp.cacheBehavior = std::get<0>(operation);
    const auto& table = std::get<1>(operation);
    if (table.has_value() && std::holds_alternative<std::string>(*table)) {
      cppOp.table = std::get<std::string>(*table);
    }
    cppOp.sql = std::get<2>(operation);
    for (const auto& args : std::get<3>(operation)) {
      cppOp.argBatches.push_back(toSqliteArgs(args));
    }
    cppOps.push_back(std::move(cppOp));
  }
  withSqliteErrorCode(kWriteFailed, [&] { database().batch(cppOps); });
}

std::vector<std::string> HybridNitromelonDatabase::destroyMatching(const std::string& table, const std::string& sql,
                                                                    const std::vector<NitroSqliteValue>& args,
                                                                    bool permanently, bool isUnconditional) {
  assert(initialized_);
  return withSqliteErrorCode(kWriteFailed, [&] {
    return database().destroyMatching(table, sql, toSqliteArgs(args), permanently, isUnconditional);
  });
}

void HybridNitromelonDatabase::batchJSON(const std::string& operations) {
  assert(initialized_);
  withSqliteErrorCode(kWriteFailed, [&] { database().batchJSON(operations); });
}

std::variant<nitro::NullType, std::string> HybridNitromelonDatabase::getLocal(const std::string& key) {
  assert(initialized_);
  auto value = database().getLocal(key);
  if (!value) {
    return nitro::null;
  }
  return *value;
}

std::shared_ptr<AnyMap> HybridNitromelonDatabase::unsafeLoadFromSync(double jsonId, const std::shared_ptr<AnyMap>& schema,
                                                                     const std::string& preamble,
                                                                     const std::string& postamble) {
  assert(initialized_);
  auto residual = withSqliteErrorCode(kWriteFailed, [&] {
    return database().loadFromSync(static_cast<int>(jsonId), schemaFromAnyMap(schema), preamble, postamble);
  });
  auto map = AnyMap::make(residual.size());
  for (const auto& entry : residual) {
    map->setString(entry.first, entry.second);
  }
  return map;
}

void HybridNitromelonDatabase::unsafeExecuteMultiple(const std::string& sql) {
  assert(initialized_);
  withSqliteErrorCode(kWriteFailed, [&] { database().lockAndExecuteMultiple(sql); });
}

void HybridNitromelonDatabase::unsafeResetDatabase(const std::string& schema, double schemaVersion) {
  assert(initialized_);
  // See setUpWithSchema
  try {
    database().unsafeResetDatabase(schema, static_cast<int>(schemaVersion));
  } catch (const std::exception&) {
    rethrowWithErrorCode("Failed to reset database correctly");
  }
}

// SQLiteAdapter#unsafeCloseConnection(). Closes the SQLite handle and releases this connection:
// every later call on this object throws (see database()), instead of running on a closed handle.
// Closing again is a no-op. Another adapter for the same name opens a new connection.
void HybridNitromelonDatabase::unsafeClose() {
  initialized_ = false;
  // Never opened: don't keep the key around
  std::fill(passphrase_.begin(), passphrase_.end(), '\0');
  passphrase_.clear();
  // A changeEncryptionKey() still running holds its own reference, and destroy() waits for it (the
  // native mutex). The file is closed once destroy() returns. Closing again (or after a runtime
  // teardown closed it) only releases what's left.
  std::shared_ptr<::watermelondb::Database> db;
  {
    std::lock_guard<std::mutex> lock(dbMutex_);
    ClosedBy expected = ClosedBy::Open;
    closed_.compare_exchange_strong(expected, ClosedBy::UnsafeClose);
    db.swap(db_);
  }
  if (db) {
    db->destroy();
  }
}

// The runtime that owns this object is being torn down (on Android, a React instance's
// invalidate()). Runs on whatever thread the platform calls it on. Unlike unsafeClose(), db_ stays:
// the JS thread may be inside a call holding the Database& that database() returned. destroy()
// waits for that call (the native mutex), and every later one throws, here (closed_) or in Database
// (closed handle). The Database itself is freed with this object.
void HybridNitromelonDatabase::closeForRuntimeTeardown() {
  std::shared_ptr<::watermelondb::Database> db;
  {
    std::lock_guard<std::mutex> lock(dbMutex_);
    if (closed_.load() != ClosedBy::Open) {
      return;
    }
    closed_.store(ClosedBy::RuntimeTeardown);
    db = db_;
  }
  if (db) {
    consoleLog("Closing database \"" + dbName_ + "\": the React Native runtime is being torn down");
    db->destroy();
  }
}

} // namespace margelo::nitro::watermelondb
