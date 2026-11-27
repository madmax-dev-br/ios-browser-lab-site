/* Prefix header for building the open sources against the PUBLIC iOS SDK (-include).
 * Apple builds objc4 with its internal SDK, whose <Availability.h> also knows bridgeOS.
 * The public SDK lacks the bridgeOS availability macros; these are their internal-SDK
 * spellings (attributes for a platform the lab never targets). */
#ifndef _LAB_PREFIX_H_
#define _LAB_PREFIX_H_
#include <Availability.h>
#include <AvailabilityInternal.h>
#ifndef __BRIDGEOS_AVAILABLE
#define __BRIDGEOS_AVAILABLE(v)
#endif
#ifndef __BRIDGEOS_DEPRECATED
#define __BRIDGEOS_DEPRECATED(a, b, m)
#endif
#ifndef __BRIDGEOS_UNAVAILABLE
#define __BRIDGEOS_UNAVAILABLE
#endif
#ifndef __API_AVAILABLE_PLATFORM_bridgeos
#define __API_AVAILABLE_PLATFORM_bridgeos(x) bridgeos,introduced=x
#define __API_DEPRECATED_PLATFORM_bridgeos(x,y) bridgeos,introduced=x,deprecated=y
#define __API_OBSOLETED_PLATFORM_bridgeos(x,y,z) bridgeos,introduced=x,deprecated=y,obsoleted=z
#define __API_UNAVAILABLE_PLATFORM_bridgeos bridgeos,unavailable
#endif
#endif
