// Tests native/shared/SqliteVacuum.h, behind database.vacuum(), on files set up like the apps' (WAL).
// `yarn test:native-unit` runs it against both builds, with an encrypted database too in the
// encryption build.

#include "SqliteVacuum.h"

#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iterator>
#include <string>
#include <sys/resource.h>
#include <sys/stat.h>
#include <unistd.h>

using watermelondb::SqliteError;
using watermelondb::vacuumDatabase;

static int failures = 0;

#define CHECK(condition)                                                                       \
    do {                                                                                       \
        if (!(condition)) {                                                                    \
            std::fprintf(stderr, "%s:%d: CHECK failed: %s\n", __FILE__, __LINE__, #condition); \
            failures += 1;                                                                     \
        }                                                                                      \
    } while (0)

static const char *kDeletedText = "deleted-secret-text";

static void removeDatabase(const std::string &path) {
    for (const char *suffix : {"", "-wal", "-shm", "-journal"}) {
        std::remove((path + suffix).c_str());
    }
}

static std::string tempPath(const char *name) {
    const char *dir = std::getenv("TMPDIR");
    std::string path = std::string(dir && *dir ? dir : "/tmp") + "/nitromelon-vacuum-" + std::to_string(getpid()) + "-" + name + ".db";
    removeDatabase(path);
    return path;
}

static int exec(sqlite3 *db, const std::string &sql) {
    return sqlite3_exec(db, sql.c_str(), nullptr, nullptr, nullptr);
}

static std::string scalar(sqlite3 *db, const char *sql) {
    sqlite3_stmt *statement = nullptr;
    std::string result;
    if (sqlite3_prepare_v2(db, sql, -1, &statement, nullptr) == SQLITE_OK && sqlite3_step(statement) == SQLITE_ROW) {
        const unsigned char *text = sqlite3_column_text(statement, 0);
        result = text ? reinterpret_cast<const char *>(text) : "";
    }
    sqlite3_finalize(statement);
    return result;
}

static sqlite3 *open(const std::string &path, const std::string &key = "", bool exclusive = false) {
    sqlite3 *db = nullptr;
    if (sqlite3_open_v2(path.c_str(), &db, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_URI, nullptr) !=
        SQLITE_OK) {
        std::fprintf(stderr, "can't open %s\n", path.c_str());
        std::exit(1);
    }
    if (!key.empty()) {
#if NITROMELON_ENCRYPTION
        CHECK(sqlite3_key_v2(db, "main", key.data(), (int)key.size()) == SQLITE_OK);
        // As encryption::openWithKey
        CHECK(exec(db, "pragma temp_store = memory; pragma secure_delete = on;") == SQLITE_OK);
#endif
    }
    // As Database's constructor. No busy_timeout: a lock fails at once
    CHECK(exec(db, "pragma journal_mode = wal;") == SQLITE_OK);
    if (exclusive) {
        CHECK(exec(db, "pragma locking_mode = exclusive;") == SQLITE_OK);
    }
    return db;
}

static long long fileSize(const std::string &path) {
    struct stat st;
    return stat(path.c_str(), &st) == 0 ? (long long)st.st_size : 0;
}

static bool fileContains(const std::string &path, const std::string &text) {
    std::ifstream file(path, std::ios::binary);
    std::string bytes((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
    return bytes.find(text) != std::string::npos;
}

// `rows` rows of about 1 kB, of which all but the last 10 are deleted
static void fillAndDelete(sqlite3 *db, int rows) {
    std::string count = std::to_string(rows);
    CHECK(exec(db, "pragma user_version = 7;"
                   "create table tasks (id primary key, body text); create index tasks_body on tasks (body);"
                   "create table local_storage (key varchar(16) primary key not null, value text not null);"
                   "insert into local_storage values ('k', 'v');") == SQLITE_OK);
    CHECK(exec(db, "with recursive n(i) as (select 1 union all select i + 1 from n where i < " + count +
                       ") insert into tasks select 't' || i, case when i > " + count + " - 10 then 'kept' else '" +
                       kDeletedText + "' end || i || hex(zeroblob(200)) from n") == SQLITE_OK);
    CHECK(exec(db, "delete from tasks where body like '" + std::string(kDeletedText) + "%'") == SQLITE_OK);
}

static void checkContent(sqlite3 *db) {
    CHECK(scalar(db, "select count(*) from tasks where body like 'kept%'") == "10");
    CHECK(scalar(db, "select count(*) from tasks") == "10");
    CHECK(scalar(db, "select value from local_storage where key = 'k'") == "v");
    CHECK(scalar(db, "pragma user_version") == "7");
    CHECK(scalar(db, "select count(*) from sqlite_master where name = 'tasks_body'") == "1");
    CHECK(scalar(db, "pragma integrity_check") == "ok");
}

// The code vacuumDatabase() threw with, or SQLITE_OK
static int vacuumError(sqlite3 *db, std::string *message = nullptr) {
    try {
        vacuumDatabase(db);
        return SQLITE_OK;
    } catch (const SqliteError &error) {
        if (message) {
            *message = error.what();
        }
        return error.code;
    }
}

static void shrinksTheFileAndEmptiesTheWal(const std::string &key, bool exclusive) {
    std::string path = tempPath("shrinks");
    sqlite3 *db = open(path, key, exclusive);
    fillAndDelete(db, 5000);
    CHECK(exec(db, "pragma wal_checkpoint(truncate)") == SQLITE_OK);
    long long sizeBefore = fileSize(path);
    CHECK(scalar(db, "pragma freelist_count") != "0");
    if (key.empty()) {
        CHECK(fileContains(path, kDeletedText));
    }

    CHECK(vacuumError(db) == SQLITE_OK);

    CHECK(scalar(db, "pragma journal_mode") == "wal");
    CHECK(scalar(db, "pragma freelist_count") == "0");
    CHECK(fileSize(path) < sizeBefore / 10);
    CHECK(fileSize(path + "-wal") == 0);
    CHECK(!fileContains(path, kDeletedText));
    CHECK(!fileContains(path + "-wal", kDeletedText));
    checkContent(db);
    // The connection still works
    CHECK(exec(db, "insert into tasks values ('new', 'new')") == SQLITE_OK);
    CHECK(exec(db, "delete from tasks where id = 'new'") == SQLITE_OK);
    CHECK(vacuumError(db) == SQLITE_OK);
    CHECK(sqlite3_close(db) == SQLITE_OK);

    // And opens again, with the same key
    db = open(path, key);
    checkContent(db);
    CHECK(sqlite3_close(db) == SQLITE_OK);
#if NITROMELON_ENCRYPTION
    if (!key.empty()) {
        CHECK(!fileContains(path, "SQLite format 3"));
        CHECK(!fileContains(path, "kept"));
    }
#endif
    removeDatabase(path);
}

static void isBusyWhileAnotherConnectionReads() {
    std::string path = tempPath("reader");
    sqlite3 *db = open(path);
    fillAndDelete(db, 5000);
    sqlite3 *reader = open(path);
    CHECK(exec(reader, "begin; select count(*) from tasks;") == SQLITE_OK);

    std::string message;
    CHECK(vacuumError(db, &message) == SQLITE_BUSY);
    CHECK(message.find(" - sqlite error 5 ") != std::string::npos);
    CHECK(message.find("No data was lost, call vacuum() again") != std::string::npos);
    checkContent(db);
    CHECK(exec(db, "insert into tasks values ('new', 'new'); delete from tasks where id = 'new'") == SQLITE_OK);

    CHECK(exec(reader, "commit") == SQLITE_OK);
    CHECK(vacuumError(db) == SQLITE_OK);
    CHECK(fileSize(path + "-wal") == 0);
    CHECK(!fileContains(path, kDeletedText));
    checkContent(db);
    checkContent(reader);
    sqlite3_close(reader);
    sqlite3_close(db);
    removeDatabase(path);
}

static void isBusyWhileAnotherConnectionWrites() {
    std::string path = tempPath("writer");
    sqlite3 *db = open(path);
    fillAndDelete(db, 5000);
    std::string pagesBefore = scalar(db, "pragma page_count");
    sqlite3 *writer = open(path);
    CHECK(exec(writer, "begin immediate") == SQLITE_OK);

    std::string message;
    CHECK((vacuumError(db, &message) & 0xff) == SQLITE_BUSY);
    CHECK(message.find("No data was lost, call vacuum() again") != std::string::npos);
    CHECK(scalar(db, "pragma page_count") == pagesBefore);
    checkContent(db);

    CHECK(exec(writer, "rollback") == SQLITE_OK);
    CHECK(vacuumError(db) == SQLITE_OK);
    CHECK(!fileContains(path, kDeletedText));
    checkContent(db);
    sqlite3_close(writer);
    sqlite3_close(db);
    removeDatabase(path);
}

static void failsInATransaction() {
    std::string path = tempPath("full");
    sqlite3 *db = open(path);
    fillAndDelete(db, 100);
    // Any error other than a lock
    CHECK(exec(db, "begin") == SQLITE_OK);
    std::string message;
    CHECK(vacuumError(db, &message) == SQLITE_ERROR);
    CHECK(message.find("No data was lost") == std::string::npos);
    CHECK(exec(db, "commit") == SQLITE_OK);
    checkContent(db);
    CHECK(vacuumError(db) == SQLITE_OK);
    sqlite3_close(db);
    removeDatabase(path);
}

static void worksInMemory() {
    for (const char *name : {":memory:", "file:vacuum-test?mode=memory&cache=shared"}) {
        sqlite3 *db = open(name);
        fillAndDelete(db, 100);
        CHECK(vacuumError(db) == SQLITE_OK);
        CHECK(scalar(db, "pragma freelist_count") == "0");
        checkContent(db);
        sqlite3_close(db);
    }
}

// Not a check: NITROMELON_VACUUM_TIMES=1 prints how long a vacuum takes when half the rows are deleted,
// and how much it raises the process's peak memory (a keyed connection keeps temporary files in memory)
static double peakMegabytes() {
    struct rusage usage;
    getrusage(RUSAGE_SELF, &usage);
#ifdef __APPLE__
    return usage.ru_maxrss / 1e6;
#else
    return usage.ru_maxrss / 1e3;
#endif
}

static void printTimes(const std::string &key) {
    for (int megabytes : {14, 100}) {
        std::string path = tempPath("times");
        sqlite3 *db = open(path, key);
        int rows = megabytes * 1000;
        CHECK(exec(db, "create table tasks (id primary key, body text);"
                       "with recursive n(i) as (select 1 union all select i + 1 from n where i < " + std::to_string(rows) +
                           ") insert into tasks select 't' || i, hex(randomblob(460)) from n;"
                           "pragma wal_checkpoint(truncate); delete from tasks where rowid % 2;"
                           "pragma wal_checkpoint(truncate);") == SQLITE_OK);
        long long before = fileSize(path);
        double peakBefore = peakMegabytes();
        auto start = std::chrono::steady_clock::now();
        CHECK(vacuumError(db) == SQLITE_OK);
        auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - start).count();
        std::printf("%s %.1f MB -> %.1f MB in %lld ms, peak memory +%.1f MB\n", key.empty() ? "plain" : "encrypted",
                    before / 1e6, fileSize(path) / 1e6, (long long)ms, peakMegabytes() - peakBefore);
        sqlite3_close(db);
        removeDatabase(path);
    }
}

int main() {
    shrinksTheFileAndEmptiesTheWal("", false);
    shrinksTheFileAndEmptiesTheWal("", true);
    isBusyWhileAnotherConnectionReads();
    isBusyWhileAnotherConnectionWrites();
    failsInATransaction();
    worksInMemory();
#if NITROMELON_ENCRYPTION
    shrinksTheFileAndEmptiesTheWal("correct horse", false);
#endif
    if (std::getenv("NITROMELON_VACUUM_TIMES")) {
        printTimes("");
#if NITROMELON_ENCRYPTION
        printTimes("correct horse");
#endif
    }

    if (failures) {
        std::fprintf(stderr, "SqliteVacuumTest: %d check(s) failed\n", failures);
        return 1;
    }
    std::printf("SqliteVacuumTest: all checks passed\n");
    return 0;
}
