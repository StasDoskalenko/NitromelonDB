#pragma once

#include "HybridNitromelonDatabaseSpec.hpp"
#include "Database.h"

#include <atomic>
#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

namespace margelo::nitro::watermelondb {

class HybridNitromelonDatabase : public HybridNitromelonDatabaseSpec {
public:
  HybridNitromelonDatabase(std::string dbName, bool usesExclusiveLocking);

  NitromelonInitializeResult initialize(const std::string& dbName, double expectedVersion) override;
  void setUpWithSchema(const std::string& dbName, const std::string& schema, double schemaVersion) override;
  void setUpWithMigrations(const std::string& dbName, const std::string& migrationSchema, double fromVersion,
                           double toVersion) override;
  std::variant<nitro::NullType, std::string, std::shared_ptr<AnyMap>> find(const std::string& tableName,
                                                                          const std::string& id) override;
  std::vector<std::variant<std::string, std::shared_ptr<AnyMap>>>
  query(const std::string& tableName, const std::string& sql,
        const std::vector<std::variant<nitro::NullType, bool, std::string, double>>& args) override;
  std::vector<std::variant<std::string, std::vector<std::variant<nitro::NullType, bool, std::string, double>>>>
  queryAsArray(const std::string& tableName, const std::string& sql,
               const std::vector<std::variant<nitro::NullType, bool, std::string, double>>& args) override;
  std::vector<std::string> queryIds(const std::string& sql,
                                    const std::vector<std::variant<nitro::NullType, bool, std::string, double>>& args) override;
  std::vector<std::shared_ptr<AnyMap>>
  unsafeQueryRaw(const std::string& sql,
                 const std::vector<std::variant<nitro::NullType, bool, std::string, double>>& args) override;
  double count(const std::string& sql,
               const std::vector<std::variant<nitro::NullType, bool, std::string, double>>& args) override;
  void batch(const std::vector<std::tuple<double, std::optional<std::variant<nitro::NullType, std::string>>, std::string,
                                          std::vector<std::vector<std::variant<nitro::NullType, bool, std::string, double>>>>>&
                 operations) override;
  std::vector<std::string> destroyMatching(const std::string& table, const std::string& sql,
                                           const std::vector<std::variant<nitro::NullType, bool, std::string, double>>& args,
                                           bool permanently, bool isUnconditional) override;
  void batchJSON(const std::string& operations) override;
  std::variant<nitro::NullType, std::string> getLocal(const std::string& key) override;
  std::shared_ptr<AnyMap> unsafeLoadFromSync(double jsonId, const std::shared_ptr<AnyMap>& schema,
                                             const std::string& preamble, const std::string& postamble) override;
  void unsafeExecuteMultiple(const std::string& sql) override;
  void unsafeResetDatabase(const std::string& schema, double schemaVersion) override;
  void unsafeClose() override;
  void onMemoryWarning(const std::function<void()>& callback) override;
  void setEncryption(const std::string& passphrase, bool allowUnencrypted, bool plaintextHeader) override;
  bool hasPlaintextHeader() override;
  bool isEncrypted() override;
  std::shared_ptr<Promise<void>> changeEncryptionKey(const std::string& newPassphrase) override;
  double encryptionProgress() override;

protected:
  void loadHybridMethods() override;

private:
  // Raw-JSI fast paths for the read methods that return records. The generated `query` /
  // `unsafeQueryRaw` go SQLite row -> SqliteRow -> AnyMap -> jsi::Object; these build the
  // jsi::Object straight from the SQLite statement, reusing one PropNameID per column. The
  // JS dispatcher prefers them when present. Same arguments as the typed methods.
  jsi::Value queryJSI(jsi::Runtime& runtime, const jsi::Value& thisValue, const jsi::Value* args, size_t count);
  jsi::Value unsafeQueryRawJSI(jsi::Runtime& runtime, const jsi::Value& thisValue, const jsi::Value* args, size_t count);
  jsi::Value batchJSI(jsi::Runtime& runtime, const jsi::Value& thisValue, const jsi::Value* args, size_t count);
  // Raw rather than in the Nitro spec, so JS can feature-detect it on older native builds
  jsi::Value setStoreWholeNumbersAsIntegers(jsi::Runtime& runtime, const jsi::Value& thisValue, const jsi::Value* args,
                                            size_t count);
  // SQLiteAdapter's commitDurability. Raw for the same reason
  jsi::Value setCommitDurability(jsi::Runtime& runtime, const jsi::Value& thisValue, const jsi::Value* args,
                                 size_t count);

  ::watermelondb::Database& database();
  // platform::onDestroy: the React Native runtime is going away. Closes the file like unsafeClose(),
  // but may run on another thread, so db_ stays (see the .cpp)
  void closeForRuntimeTeardown();

  std::string dbName_;
  bool usesExclusiveLocking_;
  bool initialized_ = false;
  // Set by unsafeClose() or closeForRuntimeTeardown(): no call opens the database again (see
  // database()). Atomic: the teardown can set it from another thread. Changed under dbMutex_.
  enum class ClosedBy : std::uint8_t { Open, UnsafeClose, RuntimeTeardown };
  std::atomic<ClosedBy> closed_{ClosedBy::Open};
  std::shared_ptr<::watermelondb::Database> db_;
  // Guards db_ against the memory alert and the runtime teardown, which read it from another thread
  // while database() can set it and unsafeClose() can release it. Everything else touches db_ on
  // the JS thread.
  std::mutex dbMutex_;
  // From setEncryption(), used once to open db_, then cleared
  std::string passphrase_;
  bool allowUnencrypted_ = false;
  bool plaintextHeader_ = false;
  // From setStoreWholeNumbersAsIntegers(), applied when db_ opens
  bool storeWholeNumbersAsIntegers_ = false;
  // From setCommitDurability(), used when db_ opens: "normal", "full", or empty for the default
  std::string commitDurability_;
  std::function<void()> memoryWarningCallback_;
};

} // namespace margelo::nitro::watermelondb
