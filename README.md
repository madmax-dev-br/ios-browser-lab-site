# iOS Browser Lab

A static web page that runs an iOS developer build (an unencrypted arm64 `.app` or `.ipa`) in the browser. The app's own
arm64 code runs on an AArch64 engine written in JavaScript and WebAssembly, on an open-source userland: the Objective-C
runtime, the Swift runtime, libc++, CoreFoundation and Foundation, and an open SwiftUI built under Apple's ABI name. No
Apple binary, font or artwork is served or loaded.

Open `index.html` (the GitHub Pages site of this repository), pick one of the example apps, or drop your own `.ipa`.

- **Everything runs locally in your browser.** The page and its Workers are static files; there is no server-side logic.
  The `.ipa` you open is read in the page and never uploaded anywhere.
- **Only developer builds run.** App Store and TestFlight binaries are FairPlay-encrypted and are refused by name; the lab
  never decrypts or patches an app.
- **No telemetry.** The page sends nothing anywhere: no analytics, no crash reports, no update checks, no third-party fonts
  or scripts. The only requests that leave the page are the ones the running app itself makes, and they are listed in the
  page's network log.
- **Experimental.** Many frameworks and SwiftUI features are not implemented yet; what is missing stops the app with its name.

The example apps under `examples/` are synthetic apps written for this lab, with reference screenshots from the iOS
Simulator.

This repository holds only the built site. It is published by a script from a clean build, after an automated check that
no file carries data of the machine that built it. The third-party components the site serves, their licenses and the
sources of our modifications are listed in [`THIRD_PARTY.md`](THIRD_PARTY.md) and on [`licenses.html`](licenses.html);
the license texts and patch files are in [`third-party/`](third-party/).
