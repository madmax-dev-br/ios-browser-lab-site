/* Own empty header. objc-os.h includes the old <System/pthread_machdep.h>; the TSD
 * definitions objc4 actually uses come from libpthread's open <pthread/tsd_private.h>
 * (staged by stage-headers.sh), which is what modern libpthread provides in its place. */
#include <pthread/tsd_private.h>
