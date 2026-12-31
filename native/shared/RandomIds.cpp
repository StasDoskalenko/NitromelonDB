#include "RandomIds.h"

#include <algorithm>
#include <stdexcept>
#include <string>

#if defined(_WIN32)
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <bcrypt.h>
#elif defined(__APPLE__) || defined(__ANDROID__)
#include <stdlib.h>
#elif defined(__linux__)
#include <cerrno>
#include <sys/random.h>
#else
#error "No secure random source for this platform"
#endif

namespace watermelondb {
namespace randomids {

void fillSecureRandom(uint8_t *buffer, size_t length) {
#if defined(_WIN32)
    while (length > 0) {
        ULONG chunk = static_cast<ULONG>(std::min<size_t>(length, size_t{1} << 30));
        NTSTATUS status = BCryptGenRandom(nullptr, buffer, chunk, BCRYPT_USE_SYSTEM_PREFERRED_RNG);
        if (!BCRYPT_SUCCESS(status)) {
            throw std::runtime_error("BCryptGenRandom failed with status " +
                                     std::to_string(static_cast<unsigned long>(status)));
        }
        buffer += chunk;
        length -= chunk;
    }
#elif defined(__APPLE__) || defined(__ANDROID__)
    // Cannot fail: on error it aborts rather than return weak bytes
    arc4random_buf(buffer, length);
#else
    while (length > 0) {
        ssize_t got = getrandom(buffer, length, 0);
        if (got < 0) {
            if (errno == EINTR) {
                continue;
            }
            throw std::runtime_error("getrandom failed with errno " + std::to_string(errno));
        }
        buffer += got;
        length -= static_cast<size_t>(got);
    }
#endif
}

} // namespace randomids
} // namespace watermelondb
