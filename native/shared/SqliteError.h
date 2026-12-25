#pragma once

#include <stdexcept>
#include <string>

namespace watermelondb {

// A SQLite call failed. `code` is sqlite3_extended_errcode() when it failed, so a caller can tell a
// full disk or a lock from a bug (see HybridNitromelonDatabase::setUpWithSchema).
class SqliteError : public std::runtime_error {
public:
    SqliteError(const std::string &message, int code) : std::runtime_error(message), code(code) {}
    const int code;
};

} // namespace watermelondb
