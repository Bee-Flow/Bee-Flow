---
title: Code in apps
---

# Code in apps

Use [interactive parts](./apps-visual.md) to create and change a React component
or a whole screen in the editor. Studio builds [these components](#code-components)
together as one project. This page also covers [React blocks](./apps-look.md#free-form-surfaces-with-the-react-block),
the earlier single-file format. Both run in a sealed frame. An action can also
run a **code step** on the server in an isolate. See [Logic and steps](./apps-logic.md).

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

Describe what the app should do in **Build with AI**. The assistant can mix
standard controls and custom React components on the same canvas. App and
screen creation do not have a mode picker. Existing apps keep their current
screens and controls; enabling code components does not convert them. Add a
custom component when you need one, and use it alongside native controls.
The same component can fill a screen or appear in several places with different settings.
To add one to an existing app, ask for a new screen and name the tables, roles
and actions the screen needs. A blank home page can become the first custom screen.

If a page contains just one custom component in a single section, choose **Fill screen**.
**Use in a page** brings back the component bar so you can put content above or below it.
The component keeps its actions, data and access rules. For a page with several controls,
create a separate screen or move the other controls first. Choose **Change with AI** to
prepare an edit for that component. On a component created in the visual
editor, select any exposed part to [edit it directly](./apps-visual.md).

Custom components are enabled by default. Building a new version requires the Linux
compiler sandbox shipped with Bee Flow, with Landlock and seccomp enabled. If the
server reports `BF3004`, the administrator needs to check the launcher and host
kernel. Studio keeps the sandbox in place and leaves the published app unchanged.

After a server upgrade, Studio may need to rebuild a draft with the new
compiler when you save it. A published version keeps its saved code. If
Studio asks for a rebuild, build the draft and run its tests before publishing.

To restrict access, set
`STUDIO_APP_CODE_COMPONENTS_ENABLED=0` on the server to disable them for every
organisation, or set the organisation's `app_code_components` switch to false
to disable them for that organisation. Both switches are opt-outs and the
organisation cannot turn the feature on when the server has disabled it.
`STUDIO_APP_CODE_ENABLED` is a separate server and organisation opt-out for
React blocks and code components together. Code components require schema
version 4 or later. Individually editable parts and typed action inputs use
schema version 9. Custom components and code screens are available to signed-in
users in a web browser, including desktop and phone browsers; use the web app
when using the native mobile client.

### Connect a custom screen

A screen's interface stays in an isolated frame. Bind records to props for small lists
or declare a query with parameters for larger lists. Use app tables or models that
the viewer can read. A raw warehouse table cannot be a component's data source.

For example, declare a component called `Stock` with a `find` query, a table row
shape and the parameters `term` (string) and `cursor` (cursor). On the instance,
set the query to read the articles table with a filter on its name using
`{ "param": "term" }`. The generated row type is `Stock_find_Row`.

```tsx
import { useState } from 'react'
import { useQuery } from '@beeflow/app'

export default function Stock() {
    const [term, setTerm] = useState('')
    const page = useQuery<Stock_find_Row>('find', { term })
    return <main>
        <label>Article <input value={term} onChange={e => setTerm(e.target.value)} /></label>
        {page.loading && <p role="status">Loading…</p>}
        {page.error && <button onClick={page.refresh}>Try again</button>}
        <ul>{page.rows.map(row => <li key={row.id}>{row.name}</li>)}</ul>
        {page.hasMore && <button disabled={page.loadingMore} onClick={page.loadMore}>More</button>}
    </main>
}
```

Changing the search text starts a new read. A delayed result for the previous search
cannot replace the current one. Use the returned `total` or a measure for totals.
Pass `null` as the query name to pause a read. Use `query` for one-off reads.

Wire a named event to an app action and pass a value such as `{ id, quantity }` to
`await emit('receive', value)`. The action can read `value.id` and `value.quantity`.
Check `ok` before showing success. On success refresh the table or call
`page.refresh()` for a query. An update of one record can pass its `updated_at`
stamp to `expectedUpdatedAt` to detect competing changes.

**Logic** lists every event declared by a custom component. Filter by **Not linked**
to find the missing actions. As the app owner, choose an existing action and
press **Link**, or use **Set up with AI** to describe the behaviour. The builder
can link local actions while a separate request for an outbound action awaits
your decision. Check the destination and the data the action needs before you agree.

A computation or AI action can return a result for the user to review. Declare the
event with `returns: true`, set a `resultShape` on its sequence and use a **Return**
step. With `{ "fields": { "title": "string" } }`, only `title` is handed back.
An absent or mistyped field becomes null. A JSON field can contain a whole object,
so prefer named fields when you know what the screen needs. Ask for explicit confirmation
before a separate save action writes the proposal.

### Choose the AI technique

Describe the decision a person needs to make and the information they may use.
A single app can use several techniques.

| Task | What to request | What to check |
| --- | --- | --- |
| Sort requests | Return a category, summary and a short quote from the message using structured output. | Restrict categories to the allowed list and compare the quote with the input. |
| Read an attachment | Extract rows into an editable preview, with quantities and units in separate fields. | Flag an incomplete extraction and let someone review it before writing rows. |
| Answer a question | Search a selected knowledge base as the viewer and show sources beside the answer. | Try a question with no matching source and a user without access. |
| Look up products | Let the AI step search selected app tables under the viewer's access rules. | Use the returned ids to look up current prices. Calculate totals with a formula or a code step. |
| Record a field note | Add dictation to a multiline input when local transcription is enabled. | Let the user correct or discard the text before submission. |
| Forecast demand or estimate a cost | Run a time series forecast on dated quantities, or learn a cost estimate from past jobs and their inputs. | Compare the validation error with the baseline and highlight inputs outside the training range. |
| Review unusual invoices | Detect unusually high or low amounts within each contract type. | Show the reference range, skipped rows and group sizes before someone reviews a flagged item. |
| Allocate work or money | Optimize a one-to-one assignment, a selection within budget or a round trip between coordinates. | Check unassigned tasks and remaining budget. Distances use straight-line travel over the globe, excluding roads and traffic. |

These last three tasks use [local analysis actions](./apps-analysis.md). The app can
return a plan to a custom screen for review without sending the rows to a model provider.

Keep read, suggest and save actions separate. Review an AI connection when Studio
asks for permission. A component test can simulate a reply while the real connection
still awaits approval. For a classification, an allowed-values check with zero repair
rounds rejects an unexpected category immediately. Additional rounds can use the
model again and incur costs.

### How the assistant organises a project

Ask for the behaviour you want. The assistant looks for reusable parts in
the current project and can change a screen, its controls and their styles
together. The project keeps a screen's entry in
`components/<Name>/index.tsx` and uses nearby folders for its parts and
hooks. An app can share helpers in `lib/` and a common layout in
`app/Root.tsx`. A small control can stay in a single file.

Studio checks the resulting files after every assistant edit, including
edits to just a few lines. The assistant aims for 60 to 90 lines per module.
For a larger screen it must use a separate local module, such as a view,
hook or stylesheet. Studio gives the assistant a chance to split the work
before accepting the revision.

| Assistant output | Non-empty lines | UTF-8 size |
| --- | ---: | ---: |
| Screen or layout without a local import | 90 | 5 KiB |
| Screen or layout with local imports | 160 | 10 KiB |
| Other TypeScript or TSX module | 200 | 12 KiB |
| Stylesheet | 240 | 16 KiB |

Both limits apply. Studio's generated selection identifiers are excluded.
A larger legacy module can shrink over successive edits. The rules leave
manual source files, restored releases and imports unchanged. JSON, fonts
and images still count towards the project storage budget.

### Build, review and publish

- The builder can declare, write and build a new TSX component in one
  `app_code_component` call. It can also split files across `components/<Name>/` and
  `lib/`. `app_code_screen` connects a page to the navigation and role rules.
- TypeScript 7 checks the project and its generated app types before Vite
  builds the component modules, scoped styles, lazy imports and local assets.
  The project can use a shared layout in `app/Root.tsx` and app-relative imports
  under `@/`. The server controls plugins, packages and their versions.
  Imports include React,
  `@beeflow/app`, `@beeflow/ui`, the enabled vendor libraries and the app's own files.
  App variables, navigation and actions use declared names. Bee Flow resolves them for
  the particular instance and viewer.
- The platform administrator manages the fixed package catalogue in
  **Administration → Modules → App libraries**. New releases such as
  `decimal.js` 10.6.0 for business decimal arithmetic and `date-fns` 4.4.0
  start disabled; each exact supplied
  release must pass its test before the administrator allows it. Existing
  shipped package permissions remain in force. App code can import only
  catalogue entries the installation allows; it cannot install arbitrary npm
  packages or access server-side Node.js APIs.
- Use **Logic** to see events and
  their actions without reading source. Ask the builder to test components with
  fictional inputs and mocked actions. Try both a wide and narrow screen in **Preview**.
- A successful build pins a bundle to the draft version. Existing saved versions retain
  their bundles. Publishing requires a successful build against the current schemas and
  data model even when a review policy is disabled.

| Variable | Default | Purpose |
|----------|---------|---------|
| `STUDIO_APP_CODE_BYTES` | `16777216` | The most bytes the code files of one app may hold together. `0` = no limit. |
| `STUDIO_APP_CODE_VENDORS_OFF` | (empty) | Vendor libraries this server does not offer to code components. |

### Connecting actions and shared state

The builder can use `useStudio` from `@beeflow/app` with the declared
component name. Declare queries, variables, events and navigation targets
on the component and connect them on each placement. A read-only variable
cannot be written by a component. Route parameters come from the declared
screen contract. A screen with a numeric parameter receives a number again
when a viewer opens a saved link.

An event and its receiving sequence must agree on `inputShape`. The action
uses `value` for the event payload. A nested action gets its own inputs from
the resolved parameters of `call_action`. Supply a matching name for each field
of a record or a single parameter named `value` for a scalar. The outer
action keeps its own input. For a response, declare the matching `resultShape`
and return the value from the sequence. A [business rule](./apps-rules.md)
can still refuse the write.

### Test what happens after a click

In **Tests**, choose **New test** and **Code component**. Pick a window size,
supply fictional values and add up to eight steps. Use the exact name of a
button or tab, or a field's label or placeholder. A dropdown takes the visible
option name. For repeated buttons, give each a unique accessible name such as
**Review order 42**. A missing, disabled or ambiguous control stops the test.

Select **Phone** and **Check that the page fits without horizontal scrolling**
to check the width after the last step. Studio compares the content with the space
inside the component. A table with its own horizontal scrollbar can still fit.
If the page is wider, the test reports both widths in pixels. The builder gets
the same measurements from `app_code_render` and can save the check with
`{ "path": "layout", "op": "fits" }` in `expect`.

Tick the events you expect. For an event that returns a value, enter a sample
answer and the text the screen should show. A test can then detect a component
that requested a proposal but displayed only a success message. The component
runs against simulated answers in its own frame. Check real permissions and
record changes separately in a draft with test data.

The builder can try the same steps with `app_code_render`. When the builder
saves a component test with `app_upsert_test`, Studio tries that revision in
isolation and returns the failing step or check to the builder. The builder
can repair the component and run the test again. If the renderer is unavailable
or the turn has run out of renders, the test stays saved without a new pass.
The assistant shows the outcome below the response. Use **Open tests** to review
the steps and run them again after changes.

Here is a component test for the mobile layout.

```json
{
  "viewport": "mobile",
  "values": { "title": "Stock review" },
  "mocks": { "events": { "suggest": "Order 25" } },
  "journey": [
    { "fill": "Find article", "value": "A12" },
    { "click": "Review A12" },
    { "waitFor": { "text": "Order 25" } }
  ],
  "expect": [
    { "path": "calls", "op": "contains", "value": "emit:suggest" },
    { "path": "text", "op": "contains", "value": "Order 25" },
    { "path": "errors", "op": "isEmpty" }
  ]
}
```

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
