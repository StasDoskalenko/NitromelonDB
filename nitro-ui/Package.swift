// swift-tools-version: 6.4

import Foundation
import PackageDescription

// NitromelonDB for NitroUI (Nitro v1, "environment": "bare"). The NitroUI CLI links this package into
// the app as `.nitro/native/app-nitromelondb`, with this directory's folders linked beside it.
//
// - cpp/: the Nitro v1 HybridObjects
// - shared/: the database engine, the same sources as the React Native build (native/shared)
// - vendor/: simdjson, and SQLite3 Multiple Ciphers for the encryption build (native/vendor)
// - ios/: the iOS platform layer (native/ios/NitromelonDB), shared with React Native
//
// SQLite: the system libsqlite3, like the React Native podspec's default build. The encryption build
// (sqlite3mc) is not wired up for NitroUI yet (issue #285).

let name = "NitromelonDB"
let generated = "nitrogen/generated"
let publicHeaders = "\(generated)/apple/c++/include"
let sources = [
  "cpp",
  "shared",
  "vendor/simdjson/simdjson.cpp",
  "ios/DatabasePlatformIOS.mm",
  "\(generated)/shared/c++",
  "\(generated)/apple/c++",
  "\(generated)/apple/\(name)Autolinking.cpp",
]

let package = Package(
  name: name,
  platforms: [.iOS(.v16)],
  products: [.library(name: name, targets: [name])],
  dependencies: [
    .package(path: "../nitro-core")
  ],
  targets: [
    .target(
      name: name,
      dependencies: [
        .product(name: "NitroModules", package: "nitro-core")
      ],
      path: ".",
      exclude: excludes(keeping: sources) + ["\(publicHeaders)/module.modulemap"],
      sources: sources,
      publicHeadersPath: publicHeaders,
      cSettings: [
        .define("NITROMELON_SYSTEM_SQLITE", to: "1"),
        .headerSearchPath("shared"),
      ],
      cxxSettings: [
        .define("DEBUG", .when(configuration: .debug)),
        .define("NDEBUG", .when(configuration: .release)),
        .define("NITROMELON_SYSTEM_SQLITE", to: "1"),
        .disableWarning("nullability-extension"),
        .headerSearchPath("cpp"),
        .headerSearchPath("shared"),
        .headerSearchPath("vendor"),
        .headerSearchPath("vendor/simdjson"),
        .headerSearchPath("\(generated)/shared/c++/include"),
        // simdjson is very slow without optimization, even in Debug (same as the podspec)
        .unsafeFlags(["-Os"]),
      ],
      linkerSettings: [
        .linkedLibrary("sqlite3")
      ]
    )
  ],
  cxxLanguageStandard: .cxx20
)

// Everything under the package directory that isn't a source (SwiftPM would otherwise warn about, or
// try to build, the rest of the linked folders).
func excludes(keeping sources: [String]) -> [String] {
  var parents: Set<String> = [""]
  for source in sources {
    var components = source.split(separator: "/").dropLast()
    while !components.isEmpty {
      parents.insert(components.joined(separator: "/"))
      components = components.dropLast()
    }
  }
  let root = URL(fileURLWithPath: Context.packageDirectory)
  return parents.sorted().flatMap { parent in
    let entries =
      (try? FileManager.default.contentsOfDirectory(
        atPath: root.appendingPathComponent(parent).path)) ?? []
    return entries.sorted().compactMap { entry in
      let entryPath = parent.isEmpty ? entry : "\(parent)/\(entry)"
      return entry.hasPrefix(".") || sources.contains(entryPath) || parents.contains(entryPath)
        ? nil : entryPath
    }
  }
}
