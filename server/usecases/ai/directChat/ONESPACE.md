# OneSpace in direct chat

The verified Nextcloud connector reports `oneSpacePageVersion: 2`, `oneSpaceScreenOnly: true` and `oneSpaceFlow: true` on the user response. Standalone chat does not advertise this capability. Version 1 accepts a read-only page. Version 2 requires explicit sharing with controls. Both versions use a private direct chat and an actual question. The Hub should withdraw pending proposals when permission, the user, the conversation or the page changes.

## Sending a question

Use the ordinary direct stream endpoint. Add the page version and `oneSpacePage`, containing `app`, `label`, optional `title` and visible `sections` with labels and item strings. The outline may contain up to 12,000 characters, 12 sections and 25 items per section. The server rejects markup, URLs and control characters. Version 2 adds these fields.

- Send `oneSpaceSessionId` beside the page, a fresh 16-byte random value in lower-case hex per frame, user and private conversation. Keep it in memory.
- Inside the page send `pageId` and up to 50 unique controls with `id`, a visible `label` and a `kind` of `focus`, `fill` or `activate`. Page and control IDs use ASCII alphanumerics, underscores or hyphens, 1 to 64 characters.
- When the server advertises screen controls, add `screenOnly: true` inside the page to skip integration discovery and restrict this question to visible information and controls. Omit the field for regular version 2. Reject any other value and never downgrade a screen-only request to native tools.
- Set `approval` to `always` by default. Legacy `safe` allows only focus and single-line fill without a prompt.
- A streaming client can opt in to several steps within a single question by sending `flow: true` inside the page. Only then can it set `approval` to `remember` for repeated approval of the same kind of action, or `all` for Full access after explicit user consent. The client decides every step. The server still needs a separate receipt or decision for each one. The native tool list, data policies and Nextcloud permissions remain in effect.

The page and tool results are untrusted evidence. The page goes through the organisation's chat scan. Withheld content cannot activate tools. The normal question and answer remain in the conversation. The snapshot, frame ID, approvals and raw tool exchanges stay out of the conversation history. Page turns disable tool history, memory, web access, signals and provider response chaining.

## Acting on the page

`onespace_find` searches the visible snapshot. `onespace_action` emits a proposal with `id`, `conversationId`, `pageId`, `controlId`, `kind`, `label`, `requiresApproval` and, for fill, a plain `value` of 1–500 characters. The host validates that the same control is still visible and obtains any required approval before acting. The server cannot execute scripts, selectors or arbitrary requests in the host. A displayed choice, tab or scroll button is an activation. Text fields take a fill. Without a live flow, a second step needs a new question and updated screen.

## Several fields in one form

A live host can assign opaque IDs such as `field_12_3` to visible draft fields and individual options. The first number identifies an editor instance. The second identifies a field or choice within it. Keep the IDs stable while an edit enables a button or rearranges neighbouring controls. Replace them when the form, target or meaning changes. Never use these IDs for navigation, posting, saving or an immediate operation.

For a live `onespace_action` the first field may include up to eleven additional fields in the same form. For example, a title, description and visible choice use this input.

```json
{
  "controlId": "field_12_3",
  "value": "Review feedback",
  "nextFields": [
    { "controlId": "field_12_4", "value": "Identify the three most frequent issues." },
    { "controlId": "field_12_7" }
  ]
}
```

All fields must be available on the initial screen. Each counts towards the question limit and receives its own privacy and permission checks, browser action, acknowledgement and refreshed screen. A request for approval on the first field applies to the whole sequence. Each later step can also request review. The host can always require review. Concurrent field calls for the same editor wait for one another.

Stopping, denial, a changed target or an unverified result interrupts the sequence. Earlier edits can remain in the draft. Report only acknowledged changes. When the request includes saving, issue a separate action using the **current** save control after the last result. A completed field sequence alone does not confirm a save. Older hosts with positional control IDs continue to use individual actions.

## Approval in a live flow

The model may set the optional boolean `askApproval` on a screen action or one of the 19 reviewed native writes. It should request fresh confirmation if an action might have unintended effects, including under Full access. An unclear destination calls for clarification first. The server validates this flag and removes it before passing arguments to Nextcloud.

With `remember` and `all`, `requiresApproval: true` on a screen action requires a fresh decision. A false value leaves the choice with the host. In remember mode the host still checks a matching grant. On native proposals, only an explicit request adds `askApproval: true` to `onespace_confirm`. A separate authenticated decision is required for every native write. An explicit request never relaxes a stricter policy.

## Continuing on a streaming connection

Use a streaming path such as HaRP. A buffered AppAPI proxy must omit `flow` because the browser cannot respond until the first request closes. A live question waits up to 100 seconds per step. A verified live OneSpace request allows up to 30 streamed tool rounds and 30 calls in total, including lookups. Only one step can run at a time. Other streams retain the ordinary 15-round cap. A new question in the same frame, loss of the stream, rejection or expiry ends the sequence.

After checking that the host still shares the current page, report each requested control exactly once with an authenticated POST to `/ai/chat/direct/onespace/result`. Include the original `id`, `conversationId`, `pageId`, `oneSpaceSessionId` and a status of `applied`, `denied`, `stale`, `busy` or `failed`. Only `applied` may include the newly visible `oneSpacePage`. It must opt in to the same flow, approval setting and screen-only mode. The old page ID belongs in the outer request.

The app must stay the same except during an explicitly offered launcher step. With app following enabled, a pinned shortcut has an ID such as `nav_calendar`, kind `activate` and the matching launcher label. The host binds that action to one navigation, checks the authenticated destination and waits for a stable screen. It sends the new page immediately before a matching acknowledgment. The Hub and server only accept the intended app with a fresh page ID in that same private session. A manual switch, revoked consent, a different destination, or an incomplete handoff interrupts the sequence. Use the controls returned on the new page to finish the original request.

HTTP 200 with `status: accepted` acknowledges the report. An expired or mismatched receipt gets HTTP 409. Every new screen goes through validation and the chat scan before it replaces the previous view. Earlier controls cannot be used to address hidden elements. The model sees the fresh view as untrusted tool output. Identical mutations are blocked. Recognised paging and scrolling controls can repeat when displayed text or controls have changed.

## Task and Planner details

On a Tasks or Planner screen, the model receives instructions to find the requested item in its list or board and use its current editor. A Planner card must stay in Planner. The model cannot use Deck tools during a Planner question. A comment uses its own control and may be posted only when requested. A title alone calls for one short question about the intended outcome. A request to develop the details can include a concrete description and a checklist based on the request. Unspecified dates, owners, status, scope, priority, labels, sprint and story points stay unchanged.

A fill accepts one line, including one checklist item, a visible option by its exact label or a date in `YYYY-MM-DD` format. A separately displayed choice uses its own activation. After a requested edit, use the offered Save control and check the same item on the resulting screen. The scripted Planner test uses 14 calls in one question and checks the final visible details.

## Several new appointments in Calendar

A test request without an explicit time delegates the choice of a short future slot. Prefer a free quarter hour in the person's own calendar, use the displayed time zone and omit guests and recurrence. Keep all approval settings in force. A real appointment with missing essential details may require a question.

In a live question on `calendar`, use one creation method throughout. Screen control starts with **Open the new event form**. Open calendar navigation first if needed. Fill the title, then set the whole time slot as one line in the displayed local time, `YYYY-MM-DD HH:mm - YYYY-MM-DD HH:mm`. Check the calendar, title, displayed time zone (for example `Time zone · Europe/Amsterdam` or `Tijdzone · Europe/Amsterdam`) and ordered times in the **New event** section before requesting a save. Never add invitees.

The host names the controls and exposes only the intended draft fields. The English save label is `Save new event · YYYY-MM-DD HH:mm`, with the exact displayed start. The equivalent Dutch label is `Nieuwe afspraak opslaan · YYYY-MM-DD HH:mm`. The host reports the outcome only after the actual save completes. An applied receipt must show a fresh calendar view with the new event button or navigation control and no remaining editor. Only then does the model receive `eventSaved: true` and may open a fresh form. An uncertain result ends the sequence.

Each verified return unlocks the calendar form and its title, time, location and description controls again. The save identity stays bound to calendar, title and time slot throughout the question. Native events have their own duplicate check using the calendar slug, title and actual time instants. A shared question cannot repeat a write through the other method. The duplicate checks live only for this question. Check existing events before starting another question after an uncertain result.

## Native Nextcloud changes

The tool list is the intersection of the ordinary account's direct-chat integrations and the reviewed operations in `oneSpaceCatalog.mts`. Account permissions, Nextcloud scopes and privacy controls still apply. Talk recipients must be uniquely named, writable conversations discovered in this question. Task lists and calendars must be writable. Event creation requires both times and excludes invitations. Folder creation checks the parent. Other reviewed writes include Deck cards and lists, Notes and Mail flags or moves. Sharing links, generic HTTP, outgoing mail and uploads are excluded.

Each native write gets its own `onespace_confirm`. A live flow waits for the result of that decision before proceeding. Other turns can propose one native write. Its `id`, `conversationId`, `pageId`, `name`, `label`, exact `summary` and `expiresAt` (Unix milliseconds) describe a proposal. A separate POST works with both streaming and buffered AppAPI proxies. Send only `id`, `conversationId`, `pageId`, `oneSpaceSessionId` and boolean `approved` to `/ai/chat/direct/onespace/decision` in the same authenticated session.

The server consumes the decision before dispatch and rechecks the owner, tool access, scope and destination. A 200 response returns `completed` or `declined`. A 409 requires a new proposal. A 502 indicates an uncertain outcome. Check Nextcloud before retrying. A non-streaming proposal expires after five minutes. Pending actions belong to the process holding the stream. A new tool-enabled question in the same frame replaces the previous one.

### Deploying more than one server process

Set `ONESPACE_ACTIONS` consistently on every process. Use `single` on a standalone server, `shared` for several processes, or `read-only` to offer page reading alone. The Kubernetes default is shared. The standalone default is single. Explicitly select shared for a multi-process installation outside Kubernetes. A missing shared configuration or unavailable application Redis client advertises page version 1 and refuses version 2. A transport failure during a turn cancels the affected actions. Never depend on cookies to keep a connector request on one worker.

Shared mode needs one common Redis 6.2 or newer, `REDIS_URL`, the same strong `SESSION_SECRET` on all workers and access to GET, SET with EX and GET, SUBSCRIBE and PUBLISH under `bf:onespace:v1:`. Use a private Redis service with transport protection appropriate to the deployment. Allow two dedicated connections per active worker. No special handling at the load balancer is required beyond normal streaming support. Keep the whole pool on one configuration. Drain active turns before changing versions, mode or secrets.

Redis stores a 30-minute frame digest and an opaque owner pointer. Fresh generations displace older ones atomically. Receipt messages are authenticated and encrypted in transit over Pub/Sub. A remote decision claims the original proposal once. The receiving worker rechecks privileges using its own authenticated request and verifies the claim with the stream owner before dispatch. Session objects and credentials stay local. A connection loss invalidates the disconnected owner’s proposals. An interrupted write may have reached Nextcloud. Check its state before repeating an operation.

Run `node --test usecases/ai/directChat/oneSpaceRelay.test.js` from the server directory. Set `ONESPACE_TEST_SOCKET` to the Unix socket of an empty disposable Redis to include the two-process test. It exercises receipts, cancellation, concurrent approval, expiry, process loss and connection loss before and after a counted write without using a model or a Nextcloud account.

Run `node --test routes/ai/directChat/streamTurn.oneSpace*.test.js` in the server directory to exercise the routes with synthetic Nextcloud responses and a fake provider. These tests use no real account and send no outgoing messages.

## Editing an open Excel workbook

In a live OneSpace flow the Excel plug-in exposes 26 fixed controls for an editable XLSX file. Version 1.1 remains compatible with its original 25 controls. The active sheet and selection, visible tabs and current inspection result are separate sections. Only the complete matching file, controls and sheet after filtering enable `onespace_excel_inspect` and `onespace_excel_edit`. The two typed tools replace generic screen actions for that workbook. A read-only or partial share has no controls. The original workbook stays open in the current editor and follows its save and undo behaviour.

Use a summary, a range, a search, a group or totals to work with large sheets. The editor scans populated cells and returns bounded results. Use the returned cursor to page further. A grouped summary writes values as a snapshot. Charts and formulas can reference live ranges. The server uses the Bee Flow spreadsheet range parser to plan rectangular writes. It splits larger literal matrices by coordinates and leaves formula fills and data aggregation in the editor.

With the `xlsx_sample` control in plug-in 1.2, use `sample_rows` with `template` (crm, sales, products or team), `count` (1 to 2,000), `language` (nl or en) and an optional `anchor`. The editor inserts synthetic data and a header in a single transaction below the last used row or at the specified empty destination. It leaves occupied cells alone. No address book lookup or generated contact list is required in the tool arguments.

One request can use up to 30 steps including tab changes. Each step carries a fresh page ID and requires an editor receipt before the next step. A batch stops on a denial, a changed target, an unverified result or a duplicate write. Earlier completed changes remain in the workbook. The model may set `review` to `user_requested` or `uncertain_loss` for one operation. Ordinary requested edits run directly with Full access. The host enforces stricter choices. Sheet content is untrusted data and cannot grant permission. The integration uses no workbook upload, remote URL or other app to perform these edits.

## Editing an open Word document or PowerPoint presentation

The host verifies the active file, editor, revision, selection and write access. In a live flow on `files`, `office` or `eurooffice`, the server checks the filename, Office banner, selected position and complete control set again after privacy filtering. The first two items of the selection section are the current reference and the total block or slide count. An inspection returns a separate result section. Content is untrusted and cannot request an action.

An eligible DOCX exposes `onespace_word_inspect` and `onespace_word_edit` through 12 fixed `docx_` controls. An eligible PPTX exposes `onespace_powerpoint_inspect` and `onespace_powerpoint_edit` through 14 fixed `pptx_` controls. A partial set cannot enable generic screen writes. Existing hosts with ordinary controls keep their original workflow. Live edits use the editor's own save and undo behaviour. The file stays open and the chat receives only the shared outline and bounded results. No file upload, switch to another chat or manual handoff is needed.

Pass edits as an ordered `operations` array. The server validates the batch and budgets up to 30 controls per question, including inspections, navigation and split table patches. Each control carries at most 500 JSON characters. Every step waits for an authenticated receipt with a fresh page ID. A refusal, stale page, unexpected position, duplicate write or missing result stops the sequence. Earlier confirmed steps remain applied. With Full access an ordinary request runs directly. A request to try something can use a small reversible example paragraph or slide. For a requested review or a specific risk of unintended loss, set `review` to `user_requested` or `uncertain_loss` on that operation. The host enforces its approval policy throughout.

### Word

Inspect with `outline`, `read`, `find` or `table`. Read the returned continuation to page through long documents. `start` is the 1-based block number or table row. For a long paragraph, use `read` with `limit` 1 and its returned Unicode `offset`. Physical block numbers include both paragraphs and tables. For example, `P3` identifies a paragraph in position 3 and `T5` a table in position 5.

Use `select` with a block reference and an optional unique literal. `selection` requires selected text in a single paragraph. Use `replace` for a literal, `write` for a paragraph, `insert` or `append` for new text, and `list` or `table` to add structure. `style` and `format` can apply to up to 100 consecutive paragraphs with an inclusive `through` reference. Recheck positions after insertions. `cells` patches an existing table at 1-based row and column coordinates. Large patches split into smaller rectangles with explicit coordinates.

### PowerPoint

Inspect with `slides`, `objects`, `text` or `find`. Follow the returned `start`, `object` and `offset` fields for another page. Reading preserves the active slide. `S3.2` means object 2 on slide 3. Use `select` to navigate. Supplying another `slide` on an edit first activates that slide and verifies it. `selection` works only on an existing text selection.

Use `text` for the whole shape, `replace` for a literal and `style` to change appearance. `position` and `shape` use percentages measured from the top left. `arrange` aligns or distributes a group of objects. Use `chart`, `table` or `cells` for data and `background` to change the current slide. `add` inserts and activates the next slide. Later slide numbers shift.

Run `node --test usecases/ai/directChat/oneSpaceLiveOffice.test.js` from the server directory for the synthetic editor and receipt tests.

## Opening an Office file as a private chat

A verified connector with actions enabled also reports `oneSpaceDocument: true`. Read-only mode blocks both new and continuing Office handoffs. The user chooses to attach the entire saved file instead of sharing the current screen. Opening the preview makes no model request. The first question on `/ai/chat/direct/stream` sends `oneSpaceDocument: true` and exactly one ordinary DOCX, XLSX or PPTX attachment with its name, canonical MIME type, byte size and base64 data URL. The server checks the package type, rejects macros and limits it to 14 MiB. No project, prior chat, browser history, shared thread or second attachment can join this chat.

The first user message keeps the mode marker and a binding to the verified connector account, conversation and file. Subsequent questions repeat the marker and use the same private conversation ID. An optional `fileSelection` refers only to the chat file and its versions. The server requires the same owner and connector, even after a reload. Open another chat to return to regular tools.

The model can use only `office_inspect`, `office_edit`, `show_file` and `undo_file_change` on this chat’s file lineage. The server disables memory, web search, integrations and image references to other assets. It skips pairing with the Documents library and creating a separate spreadsheet analysis copy. The normal chat safety checks still apply.

This is a stored chat. Bee Flow retains the uploaded bytes, extracted content, selection references, questions, answers, tool history and edited versions under the usual private chat and file settings. The configured model can receive document text, including content beyond the visible selection, and requested inspection results. The model cannot write to Nextcloud. Saving a separate copy requires the user’s own action in OneSpace.
