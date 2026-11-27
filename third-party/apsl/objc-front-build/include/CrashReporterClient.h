/* Own minimal declaration. Apple links objc4 with the closed static library
 * libCrashReporterClient.a, whose job is to keep the last "crash log message" in memory
 * where a crash reporter can read it. The lab build implements the same three entry points
 * in src/lab-crashreporter.c (a static string pointer inside libobjc), so nothing is imported. */
#ifndef _CRASHREPORTERCLIENT_H_
#define _CRASHREPORTERCLIENT_H_
#ifdef __cplusplus
extern "C" {
#endif
const char *CRGetCrashLogMessage(void);
void CRSetCrashLogMessage(const char *message);
void CRSetCrashLogMessage2(const char *message);
#ifdef __cplusplus
}
#endif
#endif
