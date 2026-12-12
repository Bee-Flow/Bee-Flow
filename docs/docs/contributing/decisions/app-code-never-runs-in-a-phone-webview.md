---
title: "0051: App code does not run in a WebView on the phone"
description: Why the phone app draws nothing of an app's code components and code screens, what it shows instead, and what would have to be true before a WebView could run them.
---

# 0051: App code does not run in a WebView on the phone

**Status:** proposed for the owner of the product; in effect until decided otherwise. **Supersedes:** no earlier
record. **Code:** `mobile/src/features/apps/model/appDefinition.ts` (a code component and a code
screen are `webOnly`, the component's own `phone` choice decides what the phone shows),
`server/appStudio/code/codeComponents.mts` (`phone`: `notice` or `hide`),
`server/shared/appDefinition/schemaVersion.mjs` (what an older reader does with a definition it does not
know). **Enforced by:** `mobile/src/features/apps/model/appDefinition.test.ts` and
`server/appStudio/code/codeComponents.test.js`.

## Context

Code components, code screens and the libraries an organisation shares between them run in the browser,
in a sealed frame without access to the page around it and behind a broker that answers each call under
the viewer's own rights (the Studio guide on code components). The phone app is native, not a
WebView around the web client. A WebView on the phone could draw the same bundle, and an app builder
asked for it: one app, one set of code, both screens.

## Decision

- **The phone draws no app code.** A code component shows its `phone` choice: a short notice that the
  part opens on the web, or nothing. A code screen shows that it opens on the web. The rest of the app
  (catalogue components, actions, data, tests) works on the phone as before.
- **Libraries and the TypeScript of a code step change nothing on the phone.** A library is part of the
  bundle that only a frame runs; a code step, in JavaScript or in TypeScript, runs on the server for
  every client alike.
- **Not now, because a WebView would have to keep every promise of the frame, and cannot yet.** It would
  need (1) a frame with the same content security policy and no network of its own, which the two
  mobile WebView engines enforce differently and an operator cannot inspect; (2) the broker's origin
  checks, which assume a browser origin the app does not have; (3) the viewer's session handed to a
  second runtime, which widens what the phone has to protect; (4) the bundle and its modules delivered
  to the device, so a stale or tampered copy could run beside the server's own build. Each of the four
  is a decision about the security of every organisation, not a detail of a screen.

## What would have to be true to decide again

A WebView is worth another look when all of these hold: the broker works without a browser origin (a
signed per-frame channel instead), the policy of the frame is applied by the host and checked by a test
that fails when a WebView engine ignores it, the bundle is fetched only through the authenticated
artifact route and compared with the hash the definition pins, and the phone gets no more of the
viewer's session than a code component gets on the web. That decision gets a new record that supersedes
this one.

## Consequences

- An app builder who wants a part on the phone builds it from catalogue components or sets the
  component's phone choice to a notice.
- The phone reads a definition with a library pin or a TypeScript step as any other (the words are in
  definition version 5, which an older install refuses with a 422 and says so).
