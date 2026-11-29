# Licenses of what this front builds

| product (.work/out) | built from | license | obligations |
|---|---|---|---|
| CoreFoundation.framework/CoreFoundation | swift-corelibs-foundation `Sources/CoreFoundation` + src/cf | Apache-2.0 WITH Swift-exception (upstream); src/cf is this repository's | Ship LICENSE and NOTICE.txt of swift-corelibs-foundation; state the changes (patches/swift-corelibs-foundation). |
| Foundation.framework/Foundation | swift-foundation (Essentials, Internationalization, _FoundationCShims), swift-collections 1.1.6 (compiled in), src/foundation | Apache-2.0 WITH Swift-exception | Ship LICENSE.md of swift-foundation and LICENSE.txt of swift-collections; state the changes (patches/swift-foundation). |
| usr/lib/libicucore.A.dylib (with its data) | swift-foundation-icu (ICU 76) | Unicode-3.0 (ICU and its data); Apache-2.0 for the packaging | Keep the copyright notice and Unicode license with the binary and the data. The source headers point to http://www.unicode.org/copyright.html; the repository itself ships only the Apache LICENSE.md, so the Unicode-3.0 text must be added to the published notices. |
| usr/lib/swift/libswiftCoreFoundation.dylib, libswiftDarwin.dylib, libswiftDispatch.dylib | swift 5.4.3 `stdlib/public/{Darwin/CoreFoundation,Darwin/CoreGraphics,Platform,Darwin/Dispatch}` (gyb from 5.4.3/6.4.3 utils) | Apache-2.0 WITH Swift-exception | Ship swift's LICENSE.txt; the changes are the transforms in build-overlays.sh and tools/overlay-transform.py. |
| usr/lib/swift/libswiftSystem.dylib, libswiftSystem_Foundation.dylib | swift-system 1.8.1 `Sources/System` and `Sources/CSystem/shims.c` (build-system.sh; the second image is this repository's force-load marker and a re-export of Foundation) | Apache-2.0 WITH Swift-exception | Ship swift-system's LICENSE.txt; the changes are the transforms of tools/system-transform.py (two internal entry points declared `throws`, as Apple's ABI). |
| usr/lib/swift/libswiftos.dylib | swift 6.4.3 `stdlib/private/OSLog` (the OSLogMessage machinery), swift 5.2.5 `stdlib/public/Darwin/os` (the last open os overlay: os_log/os_signpost with a StaticString format and its C format encoder), and src/overlays/os (this repository's) | Apache-2.0 WITH Swift-exception (upstream); src/overlays/os is this repository's | Ship swift's LICENSE.txt; the changes are the transforms in tools/os-overlay.py. |
| (inside Foundation.framework/Foundation, hidden symbols) cmark-gfm 0.29.0.gfm.14 `src/*.c` (all but main.c) and `extensions/*.c` (table, strikethrough, autolink, tagfilter, tasklist, core-extensions, ext_scanners), with the generated headers written in src/cmark-config | BSD-2-Clause (cmark, John MacFarlane; the GFM extensions, GitHub, under the same license, no file of theirs carries another); MIT for `houdini.h`, `houdini_href_e.c`, `houdini_html_e.c`, `houdini_html_u.c` (Vicent Martí), `buffer.h`, `buffer.c`, `chunk.h` (GitHub, Inc.) and `utf8.c`, `utf8.h` (derived from utf8proc), as its COPYING lists them | Reproduce the BSD-2-Clause and the three MIT notices in the binary's documentation (the notice text below). Its test/ and normalize.py (other licenses) are not fetched (sparse checkout: src/, extensions/, COPYING). |
| (framework build, not linked yet) | swift 5.4.3 `stdlib/public/Darwin/Foundation`, swift-foundation main (CharacterSet, URL.FormatStyle) | Apache-2.0 WITH Swift-exception | as above |

Evaluated and not used (only in .work/candidates, never built or shipped):

- CF-1153.18 (APSL-2.0);
- darling-corefoundation (MPL-2.0 with GPL-3+/LGPL files and unlicensed Apportable files);
- darling-foundation (LGPL-2.1 with GPL files).

STRATEGY.md has the reasons.

Apple SDK headers, .tbd and .swiftinterface files are used only at build time, to compile and link against. Nothing from
them is copied into the products. No Apple binary is used.

## Notice text for the site: cmark-gfm (in Foundation)

The full text is the COPYING file of cmark-gfm 0.29.0.gfm.14 (fetched to .work/src/cmark-gfm/COPYING): the published
notices reproduce its first four sections:

- cmark: Copyright (c) 2014, John MacFarlane. All rights reserved. Redistribution and use in source and binary forms,
  with or without modification, are permitted provided that the conditions of the BSD 2-Clause license are met (the
  full text, with its disclaimer, as in COPYING).
- houdini.h, houdini_href_e.c, houdini_html_e.c, houdini_html_u.c, derived from https://github.com/vmg/houdini:
  Copyright (C) 2012 Vicent Martí, under the MIT license (full text as in COPYING).
- buffer.h, buffer.c, chunk.h, derived from code (C) 2012 GitHub, Inc., under the MIT license (full text as in COPYING).
- utf8.c and utf8.h, derived from utf8proc (http://www.public-software-group.org/utf8proc), (C) 2009 Public Software
  Group e. V., Berlin, Germany, under the MIT license (full text as in COPYING).

The site's third-party notices (lab-ui) are to include this file: requested of the lab-ui owner in FOR-LAB-UI.md.
