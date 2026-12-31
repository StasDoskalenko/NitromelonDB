#pragma once

#include <cstddef>
#include <cstdint>
#include <string>

namespace watermelondb {
namespace randomids {

constexpr char kAlphabet[] = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
constexpr size_t kAlphabetSize = sizeof(kAlphabet) - 1; // 62
constexpr size_t kBatchSize = 64;
constexpr size_t kIdLength = 16;

// Fills `buffer` with bytes from the operating system's secure random source: arc4random_buf on
// Apple platforms and Android, BCryptGenRandom on Windows (getrandom on other Linux, for the host
// unit tests). Throws std::runtime_error if the source fails; there is no weaker fallback.
void fillSecureRandom(uint8_t *buffer, size_t length);

// `kBatchSize` ids of `kIdLength` characters from `kAlphabet`, separated by commas.
//
// Each character takes the low 6 bits of one random byte; values 62 and 63 are rejected, so every
// character is equally likely (no modulo bias).
template <typename FillRandom>
std::string generate(FillRandom &&fillRandom) {
    std::string result(kBatchSize * (kIdLength + 1) - 1, ',');

    // About 1057 bytes are needed on average (62 of 64 values are accepted)
    uint8_t bytes[1088];
    size_t available = 0;
    size_t next = 0;

    for (size_t i = 0; i < kBatchSize; i++) {
        char *id = &result[i * (kIdLength + 1)];
        size_t length = 0;
        while (length < kIdLength) {
            if (next == available) {
                fillRandom(bytes, sizeof(bytes));
                available = sizeof(bytes);
                next = 0;
            }
            uint8_t value = bytes[next++] & 0x3f;
            if (value < kAlphabetSize) {
                id[length++] = kAlphabet[value];
            }
        }
    }
    return result;
}

inline std::string generate() {
    return generate(fillSecureRandom);
}

} // namespace randomids
} // namespace watermelondb
