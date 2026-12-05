#pragma once

#include <NitromelonDB/HybridNitromelonDatabaseSpec.hpp>

#include "Database.h"

#include <memory>
#include <string>
#include <unordered_map>
#include <variant>
#include <vector>

namespace margelo::nitro::nitromelondb {

// Nitro v1 (NitroUI) connection. Mirrors native/nitro/HybridNitromelonDatabase (Nitro 0.x, React
// Native) method for method; both drive ::watermelondb::Database from native/shared. The v1 API
// differs in its types (Record instead of AnyMap, Callback, Promise by value) and in how the raw-JSI
// methods are registered (a HybridClass descriptor instead of loadHybridMethods()).
class HybridNitromelonDatabase final : public HybridNitromelonDatabaseSpec {
public:
  using Value = std::variant<bool, nitro::NullType, std::string, double>;
  using Row = std::unordered_map<std::string, Value>;

  // Adds the raw-JSI fast paths on top of the generated spec's methods. JS sees one prototype chain:
  // this class's methods, then the spec's.
  struct Class {
    using Base = HybridNitromelonDatabaseSpec::Class;
    static constexpr const char* name = "HybridNitromelonDatabase";
    static const std::shared_ptr<const HybridClass>& get();
  };

  HybridNitromelonDatabase(std::string dbName, bool usesExclusiveLocking);

  NitromelonInitializeResult initialize(const std::string& dbName, double expectedVersion) override;
  void setUpWithSchema(const std::string& dbName, const std::string& schema, double schemaVersion) override;
  void setUpWithMigrations(const std::string& dbName, const std::string& migrationSchema, double fromVersion,
                           double toVersion) override;
  std::variant<nitro::NullType, std::string, Row> find(const std::string& tableName, const std::string& id) override;
  std::vector<std::variant<std::string, Row>> query(const std::string& tableName, const std::string& sql,
                                                    const std::vector<Value>& args) override;
  std::vector<std::variant<std::string, std::vector<Value>>> queryAsArray(const std::string& tableName,
                                                                          const std::string& sql,
                                                                          const std::vector<Value>& args) override;
  std::vector<std::string> queryIds(const std::string& sql, const std::vector<Value>& args) override;
  std::vector<Row> unsafeQueryRaw(const std::string& sql, const std::vector<Value>& args) override;
  double count(const std::string& sql, const std::vector<Value>& args) override;
  void batch(const std::vector<std::tuple<double, std::variant<nitro::NullType, std::string>, std::string,
                                          std::vector<std::vector<Value>>>>& operations) override;
  std::vector<std::string> destroyMatching(const std::string& table, const std::string& sql,
                                           const std::vector<Value>& args, bool permanently,
                                           bool isUnconditional) override;
  void batchJSON(const std::string& operations) override;
  std::variant<nitro::NullType, std::string> getLocal(const std::string& key) override;
  std::unordered_map<std::string, std::string> unsafeLoadFromSync(double jsonId, const NitromelonSyncSchema& schema,
                                                                  const std::string& preamble,
                                                                  const std::string& postamble) override;
  void unsafeExecuteMultiple(const std::string& sql) override;
  void unsafeResetDatabase(const std::string& schema, double schemaVersion) override;
  void unsafeClose() override;
  void onMemoryWarning(const Callback<void()>& callback) override;
  void setEncryption(const std::string& passphrase, bool allowUnencrypted, bool plaintextHeader) override;
  bool isEncrypted() override;
  bool hasPlaintextHeader() override;
  Promise<void> changeEncryptionKey(const std::string& newPassphrase) override;
  double encryptionProgress() override;

  // Raw-JSI fast paths, same contract as on React Native (see native/nitro/HybridNitromelonDatabase.hpp).
  // The JS dispatcher prefers them when present.
  jsi::Value queryJSI(jsi::Runtime& runtime, const jsi::Value& thisValue, const jsi::Value* args, size_t count);
  jsi::Value unsafeQueryRawJSI(jsi::Runtime& runtime, const jsi::Value& thisValue, const jsi::Value* args, size_t count);
  jsi::Value batchJSI(jsi::Runtime& runtime, const jsi::Value& thisValue, const jsi::Value* args, size_t count);
  jsi::Value setStoreWholeNumbersAsIntegers(jsi::Runtime& runtime, const jsi::Value& thisValue, const jsi::Value* args,
                                            size_t count);

protected:
  const std::shared_ptr<const HybridClass>& getHybridClass() override {
    return Class::get();
  }

private:
  ::watermelondb::Database& database();

  std::string dbName_;
  bool usesExclusiveLocking_;
  bool initialized_ = false;
  std::shared_ptr<::watermelondb::Database> db_;
  // From setEncryption(), used once to open db_, then cleared
  std::string passphrase_;
  bool allowUnencrypted_ = false;
  bool plaintextHeader_ = false;
  // From setStoreWholeNumbersAsIntegers(), applied when db_ opens
  bool storeWholeNumbersAsIntegers_ = false;
  std::optional<Callback<void()>> memoryWarningCallback_;
};

} // namespace margelo::nitro::nitromelondb
