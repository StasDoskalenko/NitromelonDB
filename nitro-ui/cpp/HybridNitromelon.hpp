#pragma once

#include <NitromelonDB/HybridNitromelonSpec.hpp>

#include <memory>
#include <string>

namespace margelo::nitro::nitromelondb {

// Nitro v1 (NitroUI) entry point. Same behavior as native/nitro/HybridNitromelon (Nitro 0.x, React
// Native); both sit on the engine in native/shared.
class HybridNitromelon final : public HybridNitromelonSpec {
public:
  HybridNitromelon() = default;

  std::shared_ptr<HybridNitromelonDatabaseSpec> createAdapter(const std::string& dbName, bool usesExclusiveLocking) override;
  void provideSyncJson(double id, const std::string& json) override;
  std::string getRandomIds() override;
  bool isEncryptionAvailable() override;
  std::string getDatabaseEncryptionState(const std::string& dbName) override;
};

} // namespace margelo::nitro::nitromelondb
