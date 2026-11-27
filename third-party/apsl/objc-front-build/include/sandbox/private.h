/* Own minimal declaration (libsystem_sandbox SPI, closed). objc4 uses sandbox_check() only to
 * decide between syslog and stderr for its messages; the lab build always writes to stderr
 * (patches/objc4), so the function is declared but not referenced. */
#ifndef _SANDBOX_PRIVATE_H_
#define _SANDBOX_PRIVATE_H_
#include <sys/types.h>
enum sandbox_filter_type { SANDBOX_FILTER_NONE, SANDBOX_FILTER_PATH = 1 };
#ifdef __cplusplus
extern "C"
#endif
int sandbox_check(pid_t pid, const char *operation, enum sandbox_filter_type type, ...);
#endif
