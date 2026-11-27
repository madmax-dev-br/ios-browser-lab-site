/* The three CrashReporterClient entry points objc4 calls, implemented inside libobjc
 * (Apple links the closed static library libCrashReporterClient.a for them).
 * What they do on Apple systems is keep the latest crash-log message in a well-known
 * place a crash reporter reads after a crash; here that place is a pair of globals the
 * lab's host can read from the guest when the process dies (objc_lab_crash_log_message). */
#include "CrashReporterClient.h"

__attribute__((visibility("default"), used))
const char *volatile objc_lab_crash_log_message = 0;
__attribute__((visibility("default"), used))
const char *volatile objc_lab_crash_log_message2 = 0;

const char *CRGetCrashLogMessage(void) { return objc_lab_crash_log_message; }
void CRSetCrashLogMessage(const char *message) { objc_lab_crash_log_message = message; }
void CRSetCrashLogMessage2(const char *message) { objc_lab_crash_log_message2 = message; }
