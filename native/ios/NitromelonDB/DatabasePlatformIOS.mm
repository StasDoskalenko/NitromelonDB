#include "DatabasePlatform.h"
#import <Foundation/Foundation.h>
// Also compiled without React Native, by the NitroUI package (nitro-ui/Package.swift)
#if __has_include(<React/RCTBridge.h>)
#import <React/RCTBridge.h>
#define NITROMELON_HAS_RCT_BRIDGE 1
#endif
#import <UIKit/UIKit.h>
#include <mutex>
#include <stdexcept>

namespace watermelondb {
namespace platform {

void consoleLog(std::string message) {
    NSLog(@"%s", message.c_str());
}

void consoleError(std::string message) {
    NSLog(@"Error: %s", message.c_str());
}

void initializeSqlite() {
    // Nothing to do
}

std::string resolveDatabasePath(std::string path) {
    // Default: app documents/<name>.db
    NSError *err = nil;
    NSURL *documentsUrl = [NSFileManager.defaultManager URLForDirectory:NSDocumentDirectory
                                                             inDomain:NSUserDomainMask
                                                    appropriateForURL:nil
                                                               create:false
                                                                error:&err];

    if (err) {
        NSLog(@"Error: %@", err);
        throw std::runtime_error("Failed to resolve database path - could not find documentsUrl");
    }

    NSString *dbPath = [documentsUrl URLByAppendingPathComponent:
                      [NSString stringWithFormat:@"%s.db", path.c_str()]].path;

    return std::string([dbPath cStringUsingEncoding:NSUTF8StringEncoding]);
}

void onMemoryAlert(std::function<void(void)> callback) {
    [NSNotificationCenter.defaultCenter addObserverForName:UIApplicationDidReceiveMemoryWarningNotification
                                                    object:nil
                                                     queue:nil
                                                usingBlock: ^(NSNotification *note) {
        callback();
    }];
}

NSMutableDictionary<NSNumber *, NSData *> *providedSyncJsons = [NSMutableDictionary new];
std::mutex providedSyncJsonsMutex;

extern "C" void watermelondbProvideSyncJson(int id, NSData *json, NSError **errorPtr) {
    const std::lock_guard<std::mutex> lock(providedSyncJsonsMutex);

    if (providedSyncJsons[@(id)]) {
        NSString *errorMsg = [NSString stringWithFormat:@"Sync json %i is already provided", id];
        *errorPtr = [NSError errorWithDomain:@"com.nitromelondb.error"
                                        code:-1
                                    userInfo:@{ @"NSLocalizedDescriptionKey": errorMsg }];
        return;
    }

    providedSyncJsons[@(id)] = json;
}

void provideSyncJson(int id, std::string json) {
    NSData *data = [NSData dataWithBytes:json.data() length:json.size()];
    NSError *error = nil;
    watermelondbProvideSyncJson(id, data, &error);
    if (error) {
        throw std::runtime_error(std::string([error.localizedDescription UTF8String] ?: "Failed to provide sync json"));
    }
}

std::string_view getSyncJson(int id) {
    const std::lock_guard<std::mutex> lock(providedSyncJsonsMutex);

    NSData *json = providedSyncJsons[@(id)];
    if (!json) {
        throw std::runtime_error("Sync json " + std::to_string(id) + " does not exist");
    }
    std::string_view view((char *) json.bytes, json.length);
    return view;
}

void deleteSyncJson(int id) {
    const std::lock_guard<std::mutex> lock(providedSyncJsonsMutex);
    [providedSyncJsons removeObjectForKey: @(id)];
}

void onDestroy(std::function<void()> callback) {
#ifdef NITROMELON_HAS_RCT_BRIDGE
    [NSNotificationCenter.defaultCenter addObserverForName:RCTBridgeWillReloadNotification
                                                    object:nil
                                                     queue:nil
                                                usingBlock: ^(NSNotification *note) {
        callback();
    }];
#else
    // No bridge to reload. When a NitroUI runtime goes away, it releases its HybridObjects, and the
    // database closes with its HybridNitromelonDatabase.
    (void)callback;
#endif
}

} // namespace platform
} // namespace watermelondb
