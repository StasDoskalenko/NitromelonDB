// Unit tests for the native record id generator (native/shared/RandomIds.h), which backs
// Nitromelon.getRandomIds(). Run with `yarn test:native-unit`.

#include "../shared/RandomIds.h"

#include <array>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <stdexcept>
#include <string>
#include <unordered_set>
#include <vector>

namespace randomids = watermelondb::randomids;

static int failures = 0;

#define CHECK(condition)                                                          \
    do {                                                                          \
        if (!(condition)) {                                                       \
            std::fprintf(stderr, "%s:%d: CHECK failed: %s\n", __FILE__, __LINE__, #condition); \
            failures += 1;                                                        \
        }                                                                         \
    } while (0)

static const std::string alphabet = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

static std::vector<std::string> split(const std::string &batch) {
    std::vector<std::string> ids;
    size_t start = 0;
    while (true) {
        size_t comma = batch.find(',', start);
        ids.push_back(batch.substr(start, comma == std::string::npos ? std::string::npos : comma - start));
        if (comma == std::string::npos) {
            return ids;
        }
        start = comma + 1;
    }
}

static void testFormat() {
    CHECK(alphabet == randomids::kAlphabet);
    CHECK(randomids::kAlphabetSize == 62);

    std::string batch = randomids::generate();
    CHECK(batch.size() == 64 * 17 - 1);
    std::vector<std::string> ids = split(batch);
    CHECK(ids.size() == 64);
    for (const std::string &id : ids) {
        CHECK(id.size() == 16);
        CHECK(id.find_first_not_of(alphabet) == std::string::npos);
    }
}

// Large sample: no repeated id, and every character (overall and at each of the 16 positions) is
// about equally likely. The bounds are many standard deviations wide, so a correct generator
// can't fail them by chance, while a biased mapping (e.g. byte % 62) or a broken one would.
static void testNoDuplicatesAndUniform() {
    constexpr size_t batches = 15625; // 1,000,000 ids, 16,000,000 characters
    std::unordered_set<std::string> seen;
    seen.reserve(batches * 64);
    std::array<std::array<uint64_t, 62>, 16> perPosition{};
    std::array<int, 256> index{};
    index.fill(-1);
    for (size_t i = 0; i < alphabet.size(); i++) {
        index[static_cast<unsigned char>(alphabet[i])] = static_cast<int>(i);
    }

    size_t duplicates = 0;
    bool badCharacter = false;
    for (size_t b = 0; b < batches; b++) {
        for (const std::string &id : split(randomids::generate())) {
            if (!seen.insert(id).second) {
                duplicates += 1;
            }
            for (size_t p = 0; p < id.size() && p < 16; p++) {
                int symbol = index[static_cast<unsigned char>(id[p])];
                if (symbol < 0) {
                    badCharacter = true;
                    continue;
                }
                perPosition[p][static_cast<size_t>(symbol)] += 1;
            }
        }
    }
    CHECK(seen.size() == batches * 64);
    CHECK(duplicates == 0);
    CHECK(!badCharacter);

    // Overall: expected 258,064 per symbol, standard deviation ~501. Allow +-5% (~25 sd).
    // Per position: expected 16,129, standard deviation ~125. Allow +-10% (~13 sd).
    const double overallExpected = batches * 64.0 * 16.0 / 62.0;
    const double positionExpected = batches * 64.0 / 62.0;
    for (size_t s = 0; s < 62; s++) {
        uint64_t total = 0;
        for (size_t p = 0; p < 16; p++) {
            double count = static_cast<double>(perPosition[p][s]);
            CHECK(count > positionExpected * 0.9 && count < positionExpected * 1.1);
            total += perPosition[p][s];
        }
        CHECK(total > overallExpected * 0.95 && total < overallExpected * 1.05);
    }
}

// With a known byte stream, each character is the low 6 bits of the next byte, and bytes whose
// low 6 bits are 62 or 63 are skipped.
static void testRejectionSampling() {
    uint8_t counter = 0;
    size_t requested = 0;
    auto countingSource = [&](uint8_t *buffer, size_t length) {
        requested += length;
        for (size_t i = 0; i < length; i++) {
            buffer[i] = counter++;
        }
    };
    std::string batch = randomids::generate(countingSource);

    std::string expected;
    uint8_t value = 0;
    for (size_t i = 0; i < 64; i++) {
        if (i > 0) {
            expected += ',';
        }
        for (size_t length = 0; length < 16;) {
            uint8_t low = value++ & 0x3f;
            if (low < 62) {
                expected += alphabet[low];
                length += 1;
            }
        }
    }
    CHECK(batch == expected);
    CHECK(requested > 0);

    // Every byte rejected at first: the generator asks the source again instead of giving up
    size_t calls = 0;
    auto mostlyRejected = [&](uint8_t *buffer, size_t length) {
        calls += 1;
        std::memset(buffer, calls <= 2 ? 0xff : 0x01, length);
    };
    std::string ones = randomids::generate(mostlyRejected);
    CHECK(calls == 3);
    CHECK(split(ones).size() == 64);
    CHECK(split(ones)[0] == std::string(16, '1'));
}

static void testSourceFailureThrows() {
    bool threw = false;
    try {
        randomids::generate([](uint8_t *, size_t) { throw std::runtime_error("no entropy"); });
    } catch (const std::runtime_error &error) {
        threw = std::string(error.what()) == "no entropy";
    }
    CHECK(threw);
}

static void testFillSecureRandom() {
    // Sizes that aren't a multiple of anything in particular; a run of 64 zero bytes from a
    // working source has probability 2^-512
    for (size_t length : {size_t{1}, size_t{64}, size_t{1000}, size_t{1088}}) {
        std::vector<uint8_t> bytes(length + 2, 0xab);
        randomids::fillSecureRandom(bytes.data() + 1, length);
        CHECK(bytes.front() == 0xab && bytes.back() == 0xab); // no write outside the buffer
        if (length >= 64) {
            bool allZero = true;
            for (size_t i = 1; i <= length; i++) {
                allZero = allZero && bytes[i] == 0;
            }
            CHECK(!allZero);
        }
    }
    CHECK(randomids::generate() != randomids::generate());
}

int main() {
    testFormat();
    testRejectionSampling();
    testSourceFailureThrows();
    testFillSecureRandom();
    testNoDuplicatesAndUniform();

    if (failures > 0) {
        std::fprintf(stderr, "RandomIdsTest: %d check(s) failed\n", failures);
        return 1;
    }
    std::printf("RandomIdsTest: all checks passed\n");
    return 0;
}
