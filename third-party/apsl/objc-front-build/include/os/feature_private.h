/* Own minimal declaration (no open-source release ships os/feature_private.h).
 * On Apple systems os_feature_enabled_simple() reads the FeatureFlags plists of the OS;
 * the lab's virtual device has no feature-flag overrides, so every flag has the default
 * value its caller passes. This is configuration, not a stub: objc4 documents each flag's
 * default at the call site (e.g. preoptimizedCaches=true, classRxSigning=false). */
#ifndef _OS_FEATURE_PRIVATE_H_
#define _OS_FEATURE_PRIVATE_H_
#define os_feature_enabled_simple(domain, feature, default_value) (default_value)
#define os_feature_enabled(domain, feature) (0)
#endif
