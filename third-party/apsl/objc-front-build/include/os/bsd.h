/* Own minimal declaration (libsystem_kernel SPI, no open header outside xnu's build).
 * objc4 calls it only in is_root_ramdisk(), which the lab build compiles out
 * (patches/objc4: the virtual device never boots from a ramdisk). */
#ifndef _OS_BSD_H_
#define _OS_BSD_H_
#include <stdbool.h>
#include <stddef.h>
bool os_parse_boot_arg_string(const char *which, char *where, size_t maxlen);
#endif
