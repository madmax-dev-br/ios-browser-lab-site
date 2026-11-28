# Licenses of what this front compiles into CryptoKit.framework/CryptoKit

Source: swift-crypto 5.2.0 (`b0b1963823fe828065ef49c09c8c9489f43cf7be`, https://github.com/apple/swift-crypto), fetched by
`fetch-sources.sh`. Every file compiled was scanned for its license header (2026-11-28); nothing GPL/LGPL/MPL is compiled.

| part | files compiled | license | how verified |
|---|---|---|---|
| `Sources/Crypto` (module Crypto, ABI name CryptoKit), `Sources/CryptoBoringWrapper`, `Sources/CXKCPShims` | 98 + 8 Swift, 1 C | Apache-2.0 (swift-crypto's `LICENSE.txt`, `NOTICE.txt`; SPDX header in every file) | header of every file |
| `Sources/CCryptoBoringSSL` (BoringSSL `0226f30467f540a3f62ef48d453f93927da199b6`, symbols prefixed `CCryptoBoringSSL_`) | the `.c`/`.cc` files except `crypto/bio/{connect,socket,socket_helper}.cc`; no `.S` (built with `OPENSSL_NO_ASM`) | Apache-2.0 (BoringSSL's per-file header, 480 files) | header of every file |
| `Sources/CCryptoBoringSSL/third_party/fiat` (fiat-crypto generated field arithmetic, `.h`/`.c.inc`) | included by BoringSSL's curve25519 and P-256 code | Apache-2.0: BoringSSL's `third_party/fiat/LICENSE` at the vendored commit (swift-crypto does not vendor that file) | upstream file read at the pinned commit |
| 12 BoringSSL data includes with no header (`fips_known_values.inc` of mlkem/mldsa/slhdsa, ...) | data tables | Apache-2.0 (BoringSSL) | part of the BoringSSL tree above |
| `Sources/CXKCP/FIPS202-opt64` (XKCP, SHA-3) | `KeccakHash.c`, `KeccakP-1600-opt64.c`, `KeccakSponge.c`, `SimpleFIPS202.c` and their headers | CC0-style public-domain dedication ("the implementer has waived all copyright", 13 files); `brg_endian.h`: Brian Gladman's BSD-style terms (keep the notice); two `config.h` headers without text, part of the same vendored set | header of every file |

`overlay/SecureEnclave.swift` is written here (the lab's own code); it imports the SDK's Security and
LocalAuthentication modules only to compile the declared types (SDK headers and interfaces, compile time only).

Obligations for the site's third-party notices (owner of `site/`): Apache-2.0 notice for swift-crypto (with its
`NOTICE.txt`) and BoringSSL; the fiat-crypto Apache-2.0 notice; Brian Gladman's notice for `brg_endian.h`; XKCP named as
public domain (CC0).

Not compiled: `Sources/CryptoExtras`, `Sources/_CryptoExtras` (not part of Apple's CryptoKit; they also need swift-asn1),
BoringSSL assembly, tests and benchmarks.
