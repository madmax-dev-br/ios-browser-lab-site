# complex.h: origin and licenses

`/usr/lib/system/liblab_complex.dylib` (built by `complex/build-complex.sh`, re-exported by libSystem: `macho/dyld.js` libSystemFiles) is FreeBSD's msun
complex functions built UNMODIFIED for arm64 iOS. Keep this file saying "unmodified".

- Upstream: https://github.com/freebsd/freebsd-src.git, `lib/msun/src`, tag `release/14.2.0`, commit `c8918d6c7412fce87922e9bd7e4f5c7d7ca96eb7` (the pin of
  `libm/ORIGIN.md`, the same checkout in `.work/libm/src`).
- Files: `w_cabs.c w_cabsf.c catrig.c catrigf.c s_carg.c s_cargf.c s_ccosh.c s_ccoshf.c s_cexp.c s_cexpf.c s_cimag.c s_cimagf.c s_clog.c s_clogf.c s_conj.c
  s_conjf.c s_cpow.c s_cpowf.c s_cproj.c s_cprojf.c s_creal.c s_crealf.c s_csinh.c s_csinhf.c s_csqrt.c s_csqrtf.c s_ctanh.c s_ctanhf.c k_exp.c k_expf.c`
  and `math_private.h`, copied out of the tree unchanged.
- Lab files: `ios-prelude.h` (FreeBSD's sys/cdefs macros, `_COMPLEX_H`, sincos as sin and cos), `include/fpmath.h` (empty: used only by the long double
  forms, which are not built), `exports.txt` (the 66 names), `aliases.txt` (each `*l` name is the double function: long double is double on arm64 iOS, as
  msun's own `__weak_reference` does when LDBL_MANT_DIG is 53).
- The functions msun calls (exp, log, hypot, atan2, sinh, ...) are the lab's libSystem's (JavaScript).

## Licenses
- BSD-2-Clause: David Schultz (s_csqrt*, s_cexp*, s_carg*, s_cproj*, s_ctanh*, k_exp*), Bruce D. Evans (s_clog*), Bruce D. Evans and Steven G. Kargl
  (s_ccosh*, s_csinh*), Stephen Montgomery-Smith (catrig*), Stefan Farfeleder (s_creal*, s_cimag*, s_conj*), the FreeBSD project (math_private.h).
- ISC-style (permission to use, copy, modify, and distribute): Stephen L. Moshier (s_cpow*).
- Public domain: J.T. Conklin (w_cabs*).

## Against Apple's libm (measured on macOS 27.2.1, tests/src/complex.c, 8,451 probes)
- msun differs from Apple's libm on 2,273 probes (1,148 of the 5,251 special-value ones): Apple makes other choices for some special values (cexp(x - 0i)
  gives imaginary +0, cexp(+inf - inf i) gives nan + nan i), and ordinary values differ in the last places (cpow most). Named per run as the tolerated
  'complex math' (libsystem/tolerant.js) when an image imports one of the functions.
- Apple's own open-source Libm-2026 `Source/ARM/complex.c` (github.com/apple-oss-distributions/Libm, tag Libm-2026, commit 17a5f9da; Kahan's branch-cut
  algorithms, cpow as cexp(y clog x)) built for macOS differs from Apple's current libm on only 195 probes (csqrt / csqrtf 135: today's csqrt was rewritten;
  cpow 58, clogf 2). It is under the Apple Public Source License 1.1, not 2.0: PROPOSAL for the owner to decide whether the lab may ship it (it would
  replace msun except csqrt).
- The lab's test compares with the same msun built for macOS (tests/expected/complex-msun.stdout): equal but for the libm underneath (≤ 4 ulps for
  finite results; cpow's infinite parts' signs follow cos / sin of the angle).
