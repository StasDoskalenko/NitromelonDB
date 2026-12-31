#pragma once

#include <string>
#include "NitromelonSqlite.h"
#include "SqliteError.h"

namespace watermelondb {

// Rebuilds the database file without its free pages, then copies the WAL into it and empties the WAL:
// in WAL mode, VACUUM alone leaves the file at its old size, and the deleted content on disk. Throws
// SqliteError; the content of the database never changes. Not in a transaction, and with no
// statement in progress on the connection. No JSI here, so native/tests can run it.
inline void vacuumDatabase(sqlite3 *db) {
    auto check = [db](int result, const std::string &busyHint) {
        if (result == SQLITE_OK) {
            return;
        }
        int code = sqlite3_extended_errcode(db);
        std::string message = std::string(sqlite3_errmsg(db)) + " - sqlite error " + std::to_string(code);
        if ((result & 0xff) == SQLITE_BUSY) {
            message += " (" + busyHint + " No data was lost, call vacuum() again later)";
        }
        throw SqliteError(message, code);
    };
    check(sqlite3_exec(db, "vacuum", nullptr, nullptr, nullptr),
          "Another connection is writing to the database, so it wasn't vacuumed.");
    // Unlike `pragma wal_checkpoint`, which reports a blocked checkpoint in its result row, this
    // returns SQLITE_BUSY. Does nothing if the database isn't in WAL mode
    check(sqlite3_wal_checkpoint_v2(db, "main", SQLITE_CHECKPOINT_TRUNCATE, nullptr, nullptr),
          "Another connection is using the database, so the vacuum couldn't finish.");
}

} // namespace watermelondb
