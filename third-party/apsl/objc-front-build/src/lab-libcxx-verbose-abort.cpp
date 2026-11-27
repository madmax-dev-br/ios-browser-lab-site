// std::__libcpp_verbose_abort for libobjc. objc4 links only libc++abi (not libc++.dylib);
// with the public SDK's libc++ headers, std::function's __throw_bad_function_call
// (-fno-exceptions) calls this function, which normally lives in libc++.dylib.
// libc++ documents it as a replaceable customization point; this is its default
// behavior (print the message to stderr, then abort), kept hidden inside libobjc.
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>

namespace std { inline namespace __1 {
__attribute__((visibility("hidden"), noreturn))
void __libcpp_verbose_abort(const char *format, ...) noexcept {
  va_list ap;
  va_start(ap, format);
  vfprintf(stderr, format, ap);
  va_end(ap);
  abort();
}
} }
