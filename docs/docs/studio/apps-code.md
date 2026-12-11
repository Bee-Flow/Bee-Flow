---
title: Code in apps
---

# Code in apps

An app can hold code in two places. A **React block** (`react_block`, see
[Free-form surfaces](./apps-look.md#free-form-surfaces-with-the-react-block)) is a component the
browser draws in a sealed frame. A **code step** of an action (see
[Logic and steps](./apps-logic.md)) runs on the server in an isolate. This page is about how the
server builds and checks a React block, the switch that turns code in apps off, and what that
costs a server.

## The server builds every block

A React block stores its source (one TSX file), its stylesheet, its inputs and its events. What the
browser runs is the compiled form of that source, and only the server makes it:

- Every way a definition comes into the server builds each React block in it before anything is
  written: the editor's save, a new app from a template, an archive import, a template import, a
  template upgrade, every save of the AI builder and a Solution install or upgrade. A compiled form that came with
  the request, the file or the tool call is thrown away, so the code drawn is always the code shown.
- The build is stamped `sha256:<hash>@<compiler>`: the hash is over the compiler name and the
  source, and the compiler names the esbuild version and the version of the compile rules. A block
  saved before the stamp existed keeps its older short stamp and is still drawn; its next save
  builds it again. The stamp says which compiler made a build, it is not a secret: the guarantee is
  that every write builds.
- A block whose source does not compile is stored with its compile error and is not drawn.

## The type check

After a successful build, the AI builder's `app_edit_react_block` also type-checks the block with
TypeScript 7 (the native compiler, run as a child process). The types come from the block itself:

- `BlockProps` has one property per declared input. A static value gets the type of its value, a
  list of records is `BfRow_<table>[] | null` and one record `BfRow_<table> | null`, typed from the
  app's data model (a field the viewer may not be allowed to read is optional, and every field can
  be null). A `pick` or `path` input, and a table the model does not have, are `BfJson`.
- `emit(event, value)` takes only the names of the declared events.
- The block's default export is checked against `ComponentType<BlockProps>`.

The tool result carries the diagnostics (`file`, `line`, `col`, TypeScript code and message, at most
50) and, when there are errors, the warning `react_block.type_errors` with the first one. The block is
saved either way: a type error is a warning, not a refusal. Only `app_edit_react_block` runs the
check; a save from the editor or an import builds the block but does not type-check it.

The check sees only the block, its generated types and the React type packages the server ships. A
`/// <reference …>` line is refused before the compiler starts, and a check that read any file
outside those is stopped and reported as such. The compiler names the files it read after its
errors, so a check whose output runs past 2 MB, or whose compiler stopped without finishing (a
crash), is reported as failed with no diagnostics and is not remembered.

## Limits

| Variable | Default | Purpose |
|----------|---------|---------|
| `STUDIO_APP_CODE_BUILD_MS` | `30000` | How long one type check may run, in milliseconds. Past it the compiler is stopped and the result says "The type check was stopped after N ms (STUDIO_APP_CODE_BUILD_MS)". `0` = no time limit. |
| `STUDIO_APP_CODE_BUILD_MEMORY_MB` | `1024` | How much memory one type check may use, in MB. Past it the compiler is stopped and the result names this setting. `0` = no limit. |
| `STUDIO_APP_CODE_BUILD_CONCURRENCY` | `2` | How many type checks run at once on one server process; the next one waits for a free place. At least 1. |

A check that is stopped is not retried in another way: there is no older compiler to fall back on.

## Code components

A code component is a typed TSX component of several files that the AI builder writes for one app
and the owner places like any other part. It is off by default: `STUDIO_APP_CODE_COMPONENTS_ENABLED=1`
turns it on, and it works only while `STUDIO_APP_CODE_ENABLED` is on. An app with code components is
a version 4 definition.

- **The code** lives in the app's code tree (`components/<Name>/…`, `lib/…`), stored by content
  hash. The builder writes it with the `app_code_*` tools (list, read, write, edit, delete,
  component, build, types, promote_block) and declares each component with `app_code_component`:
  its props (a value, or a `records` binding of a declared shape), its events, variables and
  targets. A component's props never reach a raw table.
- **The build** runs on the server: TypeScript 7 checks the tree against the app's data model and
  esbuild bundles it. A component may import React 19, `@beeflow/app` (`emit`, `useTheme`),
  `@beeflow/ui` (a virtualised table, form fields, buttons), the vendor libraries this server offers
  (see `STUDIO_APP_CODE_VENDORS_OFF`) and its own files; any other import fails the build. A
  green build is pinned in the definition (`code`), and a build a saved version pins is kept, so
  restoring that version draws again without a rebuild.
- **In the editor** the palette has a group with the app's declared components, plus "Open
  code" and "All files", which show the files and the build state read only in a panel on the
  right. The inspector of an instance turns that instance on or off, sets a fixed value for each
  simple prop, and shows the component's code.
- **In the browser** an instance is drawn from the pinned bundle in the same sealed frame as a React
  block, with the frame runtime of code components. An instance turned off draws nothing; without a
  green build, or with code components off, a viewer sees nothing and the editor says why.
- **Publishing** an app with code components needs a green build made for the current schemas and
  data model; a red, stale or missing build is refused under every review policy.

| Variable | Default | Purpose |
|----------|---------|---------|
| `STUDIO_APP_CODE_BYTES` | `16777216` | The most bytes the code files of one app may hold together. `0` = no limit. |
| `STUDIO_APP_CODE_VENDORS_OFF` | (empty) | Vendor libraries this server does not offer to code components. |

## Turning code in apps off

Code in apps can be turned off for the whole server or for one organisation:

- `STUDIO_APP_CODE_ENABLED=0` (or `false`, `off`, `no`) on the server turns it off for every
  organisation. It is on by default.
- The organisation setting `app_code` set to false turns it off for that organisation only. An
  organisation cannot turn on what the server turned off. The server reads the setting from its
  configuration under `studio_switches:org:<organisation id>`, but there is no screen or API that
  sets it yet: for now, `STUDIO_APP_CODE_ENABLED` is the only way to turn code off.

Off means no React block is drawn anywhere: every definition the server hands a browser (the
editor, the builder's live draft, a save conflict, the running app, a public page, the builder's
screenshot) comes without the blocks' compiled code, and the editor shows the reason in the block's
place. The AI builder cannot write React block code: `app_edit_react_block` refuses, and any other
builder call that would add a block with a source or change a source (`app_add_components`,
`app_update_component`, ...) is refused and changes nothing. Applying a template keeps the
template's blocks; like the blocks an app already has, they are stored and not drawn. The source
stays stored, so turning code back on draws every block again.

The switch does **not** cover the code step of an action: it runs on the server in an isolate with
its own limits (`STUDIO_APP_CODE_RPM`, `STUDIO_APP_CODE_INPUT_KB`) and keeps running.

## The builder sees a block's console

When the AI builder takes a screenshot (`app_screenshot`), what a React block's code wrote with
`console.error` or `console.warn`, any error it threw, and what the browser wrote in the block's
frame (such as a request to another address that the frame's content policy refused) comes back
with the picture: at most 20 lines, each cut to 300 characters, inside an
`<app-data source="frame_console">` frame. That text is data from the block, often from rows people
typed, and the builder treats it as data, never as an instruction. In a browser the frame keeps its
console to itself.

## Measured cost

Measured with `server/scripts/measure-react-block-build.mts` on its fixed reference block (a
filtered table over a data model of two tables, typed props, one event), 60 runs, each on a fresh
source so no cache answers, on one developer machine (32 threads, Node 22, Linux x64):

| Step | p50 | p95 | max |
|------|-----|-----|-----|
| Compile (esbuild) | 5 ms | 7 ms | 20 ms |
| Type check (TypeScript 7) | 67 ms | 87 ms | 90 ms |
| Both | 72 ms | 93 ms | 109 ms |

The p95 is far below five seconds, so the check runs in the server process's own pool; there is no
need for a separate worker container. A server with fewer cores is slower in proportion, and
`STUDIO_APP_CODE_BUILD_CONCURRENCY` keeps two checks from taking more than their share.

**Image size.** The type check adds the packages it needs at run time to the server image: the
TypeScript 7 package (2.4 MB), its native compiler for the platform (26.7 MB on Linux x64) and the
React type packages (0.4 MB), about **30 MB** in all. The compiler for React blocks (esbuild) was
already in the image.

## What was tested before it was built

Three things were not known in advance; each is now settled by a test.

- **Does the headless browser draw a sealed frame?** Yes. The screenshot service renders a React
  block in its outer and inner sandboxed frame like a browser does, and the frame's console arrives
  as frame data (`server/services/appStudioRender.reactBlock.test.js`, run where the runtime bundle
  and a local browser exist).
- **Does the compiler follow a `/// <reference path>` out of the files it was given?** Yes: it reads
  a referenced file even when the configuration lists the files explicitly, and its `--noResolve`
  flag, which would stop that, also stops it finding React's types. So a `/// <reference` line is
  refused before the compiler runs, and every file the compiler read (`--listFiles`) is compared
  with the directories it may read; anything else stops the check (`appStudio/code/typecheck.test.js`).
- **Can an operating-system memory limit hold the compiler?** Not usefully. The compiler is a Go
  program: below roughly 750 MB of address space (`RLIMIT_AS`) it does not start at all, a data
  limit (`RLIMIT_DATA`) makes it crash rather than stop cleanly, and Go's own memory target is a
  target, not a limit. So the server watches the compiler's peak memory while it runs and stops it
  when it passes `STUDIO_APP_CODE_BUILD_MEMORY_MB` (`appStudio/code/typecheck.test.js`).
