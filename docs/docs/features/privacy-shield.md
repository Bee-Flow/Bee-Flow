---
title: Privacy Shield
---

# Privacy Shield

Privacy Shield checks content inside Bee Flow before a model request. The policy can block a message, mask selected values or ask the sender for a decision. Supported surfaces include Direct Chat, agents, notebook chat and the team chat assistant. The checks that apply to text, documents and tool results differ.

Organisation administrators open **Admin → Privacy & Compliance → Privacy Shield**. With access to Privacy Shield alone, choose **Admin → Privacy Shield**. On a phone, start in **Settings**. Check the organisation name before changing a rule.

## Change protection for your organisation

1. Read the current status. The detector's health tells you whether a scan can run. Your settings determine which content the organisation checks, blocks or masks.
2. Select **Manage settings**. Choose whether to run the organisation's checks and adjust the rules included in its licence. Built-in categories are available on Community. Additional options such as external-tool rules and your own data types depend on the target organisation's plan.
3. Select **Review changes**. Check the organisation and the consequences before confirming. If another administrator has saved a newer version, review that version before you try again.

Turning protection off pauses the organisation's checks from the next scan. Administrators can still open this page. Personal rules, platform rules and independent workflow rules can still apply. Bee Flow can continue to record operational details about a tool call, such as its destination and outcome.

While protection is off, save changes as a **draft** for the next activation. A draft does not start a scan or change the rules in use. Discarding the draft keeps the last published settings. To resume, switch protection on, review the saved changes and confirm. A plan change alone does not publish a draft.

[Compliance](../admin/audit-and-compliance.md) evaluates the configuration and recent activity separately. It can run independently of this product.

### Review exceptions and incomplete checks

- **Pattern rules** apply the selected collections to incoming messages, replies or both. These directions also affect AI checks in automations. Choose whether a match should block a message or hide the matching text. Remove unavailable collections or ask the platform administrator to repair them before activation.
- **Incomplete checks** have separate choices for the personal data detector, Notebook AI and oversized files. Allowing a failed check to continue can expose unchecked content. When partial uploads are allowed, only checked pages are used. Automations can continue with partially checked content. A policy that cannot be read is a separate error.
- **Trusted model hosts** are treated as internal for the external-only check. A host entry covers its subdomains on the same port. Use a full hostname such as `models.example.org` or `models.example.org:8443`. Checking all models still includes trusted hosts.
- **Web search categories** follow your detection list unless you select a separate list. These categories also affect additional checks on agent tools. Availability depends on your organisation's entitlement to web search protection.

### Personal accounts

Open **Settings → Account → Privacy Shield**. **Look for personal data** controls personal detection separately from EU routing and search restrictions on uploads. On personal accounts, saving with no categories selected means Bee Flow checks every built-in category. Turn off the detection switch to stop personal scans. Platform rules still apply. In the organisation editor, saving an empty category list explicitly disables that selection.

Bee Flow checks messages on the server before forwarding them to a model. A failed settings read offers a retry and prevents saving guessed values. If a required detector is missing or unavailable, the default personal policy holds the message back. A user who selects **Send anyway** accepts that unchecked data can reach the model.

## Detected categories

Bee Flow detects **21 categories** of sensitive data. Detection runs against
outbound prompts (user → model) and inbound tool results (e.g. file contents
the agent fetched).

| Category | Examples |
|----------|----------|
| Person | "Alice Johnson", "Jan van der Berg" |
| Organization | "Bee Flow B.V.", "Acme Corp" |
| Address | "Keizersgracht 123, 1015 CJ Amsterdam" |
| DateOfBirth | `1985-03-12`, `12 maart 1985` |
| PhoneNumber | `0644137044`, `06-44137044`, `+31 6 44137044`, `(555) 123-4567` |
| Email | `alice@example.com` |
| URL | including credentialed URLs (`https://user:pass@host`) |
| IPAddress | `192.0.2.1`, `2001:db8::1` |
| IBAN | `NL91ABNA0417164300`, `NL91 ABNA 0417 1643 00`, and other EU countries |
| BankAccountNumber | domestic account numbers |
| CreditCardNumber | `4111 1111 1111 1111` |
| NationalIdentificationNumber | Dutch BSN, Belgian rijksregisternummer, German Steuer-ID, Spanish DNI, Italian codice fiscale, UK NINO |
| TaxIdentificationNumber | Dutch BTW / KVK / RSIN |
| USSocialSecurityNumber | US Social Security Numbers |
| PassportNumber | locale-aware |
| DriversLicenseNumber | locale-aware |
| LicensePlateNumber | NL, DE, BE, FR, ES, IT, UK formats |
| HealthInsuranceNumber | policy / insurer numbers |
| MedicalCondition | diagnoses and conditions |
| Medication | drug names |
| ApiKeyOrSecret | `sk-…`, `AKIA…`, `ghp_…`, long hex secrets |

Categories are enabled per organisation; the full list is available on every
tier, including Community.

## How detection works

Detection runs entirely **in your own tenant**, in the `guard-service`
container. Nothing is sent to a third-party detection API.

Detection runs in two tiers, both inside the guard:

1. **Patterns with checksums.** About fifty patterns for eleven countries
   (NL, BE, DE, FR, ES, IT, PL, SE, AT, GB, US) propose structured identifiers:
   e-mail addresses, URLs, IP addresses, IBANs, card numbers, API keys,
   national and tax identifiers, licence plates and the like. A pattern only
   proposes a candidate; many must then pass a checksum (mod-97 for an IBAN,
   Luhn for a card number, the elfproef for a BSN). Some only count when a
   keyword such as "kenteken", "rekeningnummer" or "polisnummer" appears just before the
   number. Pattern matches carry a fixed confidence.
2. **A GLiNER model** (Apache-2.0, CPU-only) reads context, so it finds what a
   pattern cannot: names, organisations, addresses, dates of birth and health
   data. It also distinguishes cases a pattern would get wrong:
   `factuurnummer 0123456789` is not treated as a phone number, while a bare
   `0644137044` is.

The email pattern includes accented letters and combining marks when masking
addresses. The Dutch account rule needs an explicit account label in the same
field. It recognises nine or ten digits, including the older Dutch grouping
of two, two, two and three digits. An unlabeled number can still be assessed
by the model. Category and region settings apply to the patterns.

Where the pattern tier covers a category fully, the model is not asked about
it at all. With no country configured that is e-mail, URL, IP address, IBAN,
card number and API key; declaring a region (`GUARD_PII_REGIONS`, for example
`NL`) hands national IDs, tax IDs and licence plates for that country to the
pattern tier too, which also makes scans faster. A checksum can raise or lower
the confidence of something the model found, but never removes it: a card
number with a typo is still personal data.

The model reads each passage once per group of related categories, and that is
where the scan time goes. A pass that cannot find anything is left out: the
group that asks for phone numbers does not run on a passage with fewer than
seven digits, because a phone number has at least seven. This changes nothing
in what is found. `GUARD_PII_GATE=wide` on the guard goes one step further and
also leaves out the groups that ask only for identifier numbers (national ID,
passport, driving licence) on a passage without a single digit, which makes
running prose noticeably faster to scan. That step is a trade: such a number
written out in words is found by default and not under `wide`. Dates of birth
and licence plates are always looked for, also in a passage without digits.
`GUARD_PII_GATE=off` runs every pass.

A configurable **confidence threshold** (default 0.7) tunes how eagerly the
model fires. Each category has its own minimum score and the slider shifts all
of them together: lower means broader detection and more false positives,
higher means fewer detections. The per-category minimums are provisional until
the next calibration run. The slider does not affect pattern matches. Above
roughly 0.85 many genuine model detections are filtered out, since a phone
number in a short message with little surrounding context can score around 0.5.

![Privacy Shield settings panel](../img/screenshots/features/privacy-shield-settings/)

## What happens on a detection

| Action | Behaviour |
|--------|-----------|
| **Block** (default) | The message is not sent; the user is told which categories were found. |
| **Tokenize** *(Enterprise)* | Each value is replaced with a placeholder such as `[email_1]` before the prompt leaves your tenant, and restored in the reply. The model never sees the real value. |

### The last check before sending

In Direct Chat and agent chat, enabling the interactive data loss prevention (DLP) check gives that check control of the text scan. By default it applies to external models. Turn on **Include internal AI models** to include internal models too. When this option is off, the DLP text scan skips internal models. Separate pattern rules and attachment checks can still run.

Choose **Ask** to let the sender review a finding, **Hide it** for automatic masking or **Do not send** to stop the message. A remembered decision applies only while the organisation permits user decisions. The optional review of messages without findings can interrupt every turn. Leave it off when a review is only needed on a detection. A short scan can finish before a progress indicator appears.

## If detection is unavailable

If the guard is unreachable or its model is still loading, Bee Flow marks the
scan as *degraded*. The default **fail closed** policy holds back a message
when a required check cannot finish. Self-hosters should allow for model
load time on startup and run more than one replica if a restart must not
interrupt service.

Longer messages are checked in parts. A short chat can run between parts
of a longer scan. By default, a failure in one part marks the affected
categories as incomplete, even if other parts succeeded. Bee Flow retries
the incomplete check the next time it sees that text.

The effect of an outage depends on where the content is used.

| Surface | When detection is unavailable |
|---------|-------------------------------|
| Chat messages | Blocked (fail closed, the default) |
| Large attachments | The unscanned part is cut off and marked, unless *attachment large-input policy* is set to fail closed |
| Optional memory in Direct Chat and agents | Omitted if a required scan fails under fail closed. The chat can continue without that memory. |
| Notebook documents and applicable knowledge-base passages | A required scan that fails under fail closed stops the turn. |
| Other knowledge-base passages and tool results | Behaviour depends on the surface and its tool policy. |
| Tool calls whose arguments carry a blocked category | Refused when the action is Block; otherwise the call goes ahead unchecked |

Patterns from **Your own data** (word lists and fixed formats) run on the Bee
Flow server, so they still apply on the surfaces that pass through.

The organisation policy is stored in `org_privacy_shield_<orgId>`. An agent can add rules of its own. Check each policy's scope before relying on it.

## Not covered yet

These surfaces send text to the language model without the message scan.
Where tool block lists apply, they still apply there.

- Typed messages in template chat and in the web page builder chat (their
  attachments are scanned)
- Voice transcripts
- The learning coach
- The builder chats (automations, App Studio, CMS)
- AI chat components in App Studio apps
- AI on publicly shared and previewed web pages

## Exceptions per app

The two hold-back columns of the kinds table, **Outside tools** and **Own
server**, hold for every tool in that column. Sometimes one app needs a kind
the column holds back: an agent that writes draft replies into the user's own
mailbox always puts a name and an e-mail address in the draft.

Under the table, **Exceptions per app** lets you release some held-back kinds
to one app only. For example: Outlook may receive person names and e-mail
addresses, while IBANs and national ID numbers stay held back for Outlook too,
and every other outside tool keeps the whole list.

- **Per column, per app, per kind.** Pick an app your organisation has, then
  tick which of the kinds that column holds back it may receive. Only
  held-back kinds are offered. When you stop holding a kind back, its
  exceptions go with it.
- **Both halves of a call.** For that app, the released kinds pass the check
  on what goes into the tool, and they are also left in what the tool sends
  back. Everything else the column holds back is still refused and still
  stripped from its results.
- **The AI still sees placeholders.** An exception changes nothing about
  **Hide from AI**: the model keeps working with `[person_1]` and
  `[email_1]`, and the real values are put back only on the way into that
  app's tool call, exactly as without an exception.
- **The app comes from the tool, not from the AI.** Bee Flow works out which
  app a tool call belongs to from the tool itself, on the server. Nothing the
  model writes into a call can claim an exception. A tool that belongs to no
  known app (built-in tools, MCP servers, custom integrations) gets no
  exception.
- **Never released:** API keys and secrets, passport numbers and driving
  licence numbers stay held back for every app. A credential has no business
  in a tool call, and an identity-document number is what an impostor needs.
  The save refuses them.
- **Everywhere the lists apply:** agent chats, direct chat, automations,
  scheduled tasks and every other place the tool lists already hold. Passages
  from a knowledge base that go into the prompt without a tool call belong to
  no app and keep the whole Own server list.
- **Who and what is logged.** Only Privacy Shield admins can change
  exceptions. Every change writes a log line with the organisation, the admin,
  the column, the app and the kinds (by their ids), never any personal data.

The legacy Web Search Guard list, when it is switched on, is a separate
setting and still applies on top.

## Org-level config fields

| Field | Default | What it controls |
|-------|:-------:|-------------------|
| `enabled` | `false` | Master toggle for a new organisation policy. |
| `dlpEnabled` / `dlpScope` | `false` / `external` | Use the DLP text scan in supported chats. Set the scope to `all` to include internal models. |
| `piiDetectionCategories` | inherited on first setup | A saved empty selection with `explicitPiiCategories` set to `true` turns off these categories. A legacy empty list selects the built-in categories. |
| `piiDetectionConfidenceThreshold` | `0.7` | Min confidence (0–1). |
| `piiDetectionAction` | `block` | `block` or `tokenize` (tokenize is Enterprise). |
| `piiFailureMode` | `fail_closed` | How to handle an unavailable detector. Takes precedence over the legacy `dlpFailureMode` for chat text. |
| `showRawPayload` | `false` | Emit tokenised prompt + token map as SSE events for transparency (debug). |
| `euModeEnabled` | `false` | GDPR-aware data handling (logs minimised). |
| `webSearchGuardEnabled` | `false` | Apply PII filter to web-search results before injection. Needs the web-search guard licence feature. |
| `toolPiiPolicy` | empty | Per tool class (`external` = outside tools, `internal` = own server): `blockCategories`, the kinds held back from every tool in the class, and optionally `appExemptions`, `{ "<app id>": ["<kind>", …] }`, the held-back kinds one app may receive (see [Exceptions per app](#exceptions-per-app)). A save that leaves `appExemptions` out keeps the stored ones; `{}` removes them. |
| `customDataTypes` | `[]` | Your own kinds of data (see [Your own data](#your-own-data)). Each one is switched on by its id in `piiDetectionCategories` and the two tool lists. |
| `customSensitiveTerms` | `[]` | The old list of your own words and patterns. Kept for one release as a copy of your own words and fixed formats; edit them under Your own data instead. |

## How redaction works

1. Detect — matches in the outbound payload.
2. Replace each match with a stable placeholder: `[email_1]`, `[internationalbankingaccountnumber_1]`, `[person_2]`, …
3. Store the placeholder ↔ original mapping with the conversation, inside your own installation (see [Token map storage](#token-map-storage)).
4. Send the redacted payload to the model.
5. On the response, restore placeholders to original values **only on your screen**.

This protects the values actually masked on that request. Missed detections, explicit exceptions and unscanned surfaces can still send personal data. A placeholder can be reversed inside Bee Flow, so treat this as pseudonymisation.

## Token map storage

| | Value |
|---|---|
| Scope | Per conversation (and per notebook) |
| Per-message | Tokens merged into the conversation's map |
| Token format | `[<category id in lower case>_<index>]` — e.g. `[email_1]`, `[phonenumber_2]`; one of your own data types uses the placeholder key you gave it (`[project_code_1]`) |
| Cap | 2,000 tokens per conversation, 5,000 per notebook; past the cap the oldest token is dropped and the drop is logged |
| Storage | Written through to the conversation or notebook row in Postgres (encrypted when encryption is configured), and kept in memory on the replica for speed |

Because the map is stored with the conversation, a follow-up turn on another
replica or after a restart still resolves its placeholders. Values are also
remembered per user, so the same e-mail address gets the same placeholder in
later conversations.

## Showing the user what was redacted

The chat can show the number and categories of masked values. The `showRawPayload` setting controls additional details such as the tokenised prompt and value mappings. Treat these details as sensitive. On follow-up replies in Direct Chat, agent chat and notebook chat, the panel can show mappings only for placeholders restored in that reply and only with this option on. A previous mapping in a conversation does not establish that the current turn was scanned.

## Your own data

*Enterprise.* The built-in kinds cover names, addresses, bank details and so on.
Your organisation also has data of its own that is just as private: project
code names, customer or contract numbers, internal product names. You add
these under **Admin → Privacy Shield → Your own data**, and the
shield hides them the same way it hides an email address.

### Three ways to recognise something

| Way | Use it for | Example |
|-----|------------|---------|
| **A list of words** | A fixed set of names you can write down. By default only whole words match, and upper and lower case do not matter. | Falcon, Heron, Kestrel |
| **A fixed format** | Numbers and codes that always look the same. Give three to five real examples and Bee Flow works out the format; you can also write the pattern yourself. | `KL-12345` |
| **Recognised by AI** | Things that vary and cannot be listed, like new project code names. The detection service recognises them from a short description. Needs the detection service to be running. At most six per organisation. | "internal project code name" |

Lists of words and fixed formats run on the Bee Flow server itself, so they keep
working when the detection service is down.

### Placeholders and the three switches

Each type gets its own placeholder, taken from its name: "Project code names"
becomes `[project_code_1]`, `[project_code_2]` and so on. You can change it in
the first step.

A type has the same three switches as the built-in kinds:

- **Hide from AI**: the value is replaced by its placeholder before a message
  reaches the AI. On by default.
- **Outside tools**: the value is never sent to tools outside your organisation,
  such as web search or email. On by default.
- **Own server**: the value is never sent to tools on your own server. Off by
  default.

Your own types work everywhere the shield works: chats, attachments, the
knowledge base, memory, tool results and automations.

### Testing and tuning

The second step is a small test bench.

1. **Test sentences.** An assistant can write example sentences for you. It only
   sees the name, your one-sentence description, and made-up look-alikes of your
   examples (`KL-83920` instead of `KL-12345`). Your real examples never leave
   your server: Bee Flow puts them into the sentences after the assistant is done.
   Do not put real names or numbers in the description, because the assistant
   reads it. You can also write sentences yourself.
2. **Mark what should be hidden.** Select the text with the mouse, or use
   "Mark what should be hidden…" on a sentence and type the text. "Nothing
   should be hidden here" marks a sentence that must stay as it is.
3. **Test.** Each sentence then shows what was found, what was missed and what
   was hidden by mistake (a false alarm), and the summary reads, for example,
   "Finds 19 of 20 · 1 false alarm". Click a result to say whether it was right.
4. **Tune automatically.** With at least five marked sentences, Bee Flow tries
   other settings on the same sentences and keeps the best one. You see what
   changed in one line, and you can undo it.

"Try your own text" shows what one sentence would look like to the AI. Test
sentences are stored encrypted and only administrators can read them.

"Add to the list" puts the type on the list; press **Save** to switch it on.

### On a Community licence

Words and patterns added under the old "Always hide these" list were moved into
Your own data as types marked "From your old list". They keep being hidden. On a
Community licence you can see them and remove them, but adding or changing a
type requires a licence that includes custom data types.

## Where your data went: how the location is determined

### Read tool activity

A finding means the scan detected personal data in a tool's input, its result or both. It does not tell you which way the data travelled. For example, 30 detections on your own server do not establish that any personal data reached an external service.

Read the location and outcome separately. A call may have been blocked or failed. A call without a recorded scan is **not checked**. If the destination is unknown or only a network edge is visible, the organisation cannot infer the location of the service behind it. Use **Review tool rules** to inspect what the current policy holds back from tools.

With advanced monitoring, open the activity details to view a map of calls to connected apps, MCP servers, HTTP steps and web pages in the selected period. Calls to AI models are excluded. Each pin groups activity by destination. The line from your own server identifies the endpoint.

### The actual connection, not a guess

The location of a call is taken **at the moment of the call, from the
connection itself**: the IP address the data was sent to. Not a DNS lookup
afterwards, not a guess from the host name, and a reused connection counts
too. When one call reaches several hosts (a sign-in server and then the API),
each is recorded, and the call is judged by the one that was worst for your
data.

That IP address is then located **on your own server**, in a local IP
location database. By default that is DB-IP Lite (City and ASN editions,
CC BY 4.0), which comes with the server image. No address is ever sent to a
third party to be looked up. The map's footnote credits the database: "IP
geolocation by DB-IP".

A country on the map is where the receiving server stands, not who runs it. A
US company's Frankfurt region shows as Germany.

### Global networks

Many services sit behind a global network such as Cloudflare, Fastly, Akamai,
Amazon CloudFront, Google or Microsoft Front Door. Your data then goes to the
network's nearest **edge**, and the network carries it on to the service,
which you cannot see. The map shows these honestly:

- the pin is at the edge city, for example "via Cloudflare, Amsterdam", and the
  line is dashed;
- the tooltip says "Cloudflare reported its edge (AMS); the service behind it
  is not visible". The edge comes from the network's own response header, and
  is only accepted when the IP address really belongs to that network;
- these calls count neither as "stayed in Europe" nor as "left Europe". They
  get their own number under the score.

### Your own server, and places that are not known

Private addresses (your own network, the cluster's internal network) count as
**your own server**: they are drawn at the origin, not as a pin of their own.

A call whose location is not known is never placed at a guess. It is listed
under **No known location**, with the reason:

| Reason | What it means |
|--------|---------------|
| No connection was seen | The call made no connection the server could observe. |
| The tool runs as a separate program | For example an MCP server started as its own process. Its connections are not visible. |
| Sent through a proxy | The server only sees the proxy, not what is behind it. |
| The location database is missing | The IP location database is not installed on this server. |
| Old record | Recorded before this version, when locations were not measured exactly. |

### The score

**Stayed in Europe** (inside the EEA, plus Switzerland and the UK) is scored
over the calls whose location is known: your own server, inside Europe, or
outside it. A call to a destination outside Europe with a personal data finding counts double.
Calls through a global network and calls with no known location are left out
of the score and shown as their own numbers.

### Using the map

- The first view zooms to your traffic: all of it, including the whole curve
  of every line. Traffic that stays in Europe starts on Europe.
- Drag to move the map. Hold **Ctrl** (or **⌘**) and scroll to zoom, or
  double-click. The buttons zoom in and out, fit the traffic again, or show
  the whole world.
- Point at a pin, a line or a row in the list for where the data went, who
  runs the service, how many calls (and how many with personal data), the last
  contact, and **how we know**.
- Click a pin, a line or a row to filter the whole tab on that destination.
  Escape clears the filter.
- The tab refreshes every 30 seconds while it is open.

The origin of the lines is set by the administrator with
`BEEFLOW_SERVER_LOCATION` (see
[Environment variables](../self-hosting/env.md#service-to-service-sidecars)).
Without it, the map shows the pins but draws no lines.

## Limits and caveats

- Detection is ML-based, not perfect. Context can slip through (e.g. `our customer Jane lives at...` may not always tag the address depending on confidence). Because detection is context-driven, a value written with no surrounding clue — a bare nine-digit number, an identifier in a table cell — is harder to catch than the same value in a sentence.
- Detection adds model-inference latency per turn, growing with message length. Large document scans are correspondingly slower.
- Detection runs on the **server**, not the connector — so for Nextcloud users, redaction happens after the connector forwards the prompt.

## Where to next

- [Audit & compliance](../admin/audit-and-compliance.md) — guardrail event log + GDPR export tools.
- [Privacy & data flow](../connector/privacy.md) — what's sent at the connector hop.
