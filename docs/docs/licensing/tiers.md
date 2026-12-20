---
title: Tiers
---

# Tiers

:::warning[Subject to change]

Tier limits, pricing and feature gates on this page are still being tuned
over the coming weeks. Treat the numbers below as indicative — we'll update
this page as the structure settles.

:::

Bee Flow ships in three tiers. **Community** is the default state of a fresh
install — no licence key, no caps. Community covers the free self-hosted
core: chat with agents, knowledge bases, the Nextcloud connector (including
**signing in to Bee Flow from the Nextcloud App Store app** via Nextcloud
OAuth), multi-user with groups, themes, the skills marketplace, and **all
built-in integrations** (Google, Microsoft, AI image/music/video generation,
third-party connectors and the Nextcloud module family).

Community also ships the **no-code [automation builder](../features/automations.md)
and scheduled agent runs (Cowork)** — for free. Building automations is free; what
stays paid is **collaboration**: sharing an automation across your
team (`automation_sharing`), routing a step past a colleague for **Approvals**
(`approvals`) and **Projects** (team workspaces). On Community,
automations are private to the person who creates them — the
Community tier doesn't include sharing them across a team, so only the creator
can access them.

**Enterprise** does **not** add the built-in integrations or the automation
builder themselves — those are free in Community. What Enterprise adds is the
**collaboration** layer on top (sharing automations across a team,
**Projects** team workspaces), the **MCP Server Marketplace** *(an Enterprise
beta — a later implementation; see the [MCP library](../integrations/mcp-library.md))*,
**SSO beyond Nextcloud** (Google / Microsoft — Nextcloud OAuth login stays
Community) together with the rest of the Studio-class capabilities (voice chat,
webpage creation, meeting notes, notebooks), the
advanced Privacy Shield modes, guardrail DLP, the compliance hub (GDPR + AI
Act) — **the remaining beta features also require Enterprise** (the automation
builder + scheduled agent runs are the exception: they are GA features free in
Community). Enterprise also unlocks the paid **Admin pages** (System agents,
Usage & monitoring, Compliance, Support inbox, Appearance/branding, Product Website) — see
[Admin pages by tier](#admin-pages-by-tier) below. **Full** layers
white-label branding and sub-licence issuance on top for resellers.

Source of truth: [`server/license/tiers.js`](https://github.com/Bee-Flow/Bee-Flow/blob/main/server/license/tiers.js).

## Limits

The Community tier is uncapped. Paid tiers do not introduce smaller limits;
they add capability rather than headroom.

| Limit (`tiers.js` key) | Community | Enterprise | Full |
|-------|:---------:|:----------:|:----:|
| Users (`max_users`) | unl. | unl. | unl. |
| Agents (`max_agents`) | unl. | unl. | unl. |
| Messages / month (`max_messages_per_month`) | unl. | unl. | unl. |
| Knowledge-base sources (`max_kb_sources`) | unl. | unl. | unl. |

Conventions used elsewhere in the product (cron intervals, KB document size
cap, audit retention) are policy defaults rather than hard-coded limits and
may move at any time.

## Feature × tier matrix

| Feature | Community | Enterprise | Full |
|---------|:---------:|:----------:|:----:|
| **Core chat** |
| Basic chat with agents | ✅ | ✅ | ✅ |
| Per-agent system prompts + starter prompts | ✅ | ✅ | ✅ |
| Voice (push-to-talk + voice call) | — | ✅ | ✅ |
| **Knowledge** |
| Knowledge Bases | ✅ | ✅ | ✅ |
| Webpage creation | — | ✅ | ✅ |
| **Integrations** |
| Built-in integrations — connect & use in chat (Google, Microsoft, AI generation, third-party, Nextcloud) | ✅ | ✅ | ✅ |
| Nextcloud connector + sign-in to Bee Flow from the NC App Store app (Nextcloud OAuth) | ✅ | ✅ | ✅ |
| SSO — Google / Microsoft (OpenID Connect; [there is no SAML sign-in](../api/auth.md#saml-not-implemented)) | — | ✅ | ✅ |
| MCP Server Marketplace *(Enterprise beta — later implementation)* | — | ✅ | ✅ |
| **Workflow** |
| Automation builder (no-code, personal) | ✅ | ✅ | ✅ |
| Scheduled agent runs in Cowork (personal) | ✅ | ✅ | ✅ |
| [App Studio](../studio/apps.md) — full-stack AI app builder (GA) | — | ✅ | ✅ |
| Share automations across a team | — | ✅ | ✅ |
| Skills marketplace | ✅ | ✅ | ✅ |
| Projects (team workspaces) | — | ✅ | ✅ |
| [Solution stages](../studio/solutions.md#stages-and-deployments) — Dev / UAT / Production deployments | — | ✅ | ✅ |
| Notebooks (per-user research) | — | ✅ | ✅ |
| **Productivity** |
| Meeting notes | — | ✅ | ✅ |
| **Privacy** |
| Privacy Shield — block PII | ✅ | ✅ | ✅ |
| Privacy Shield — Tokenize & round-trip PII | — | ✅ | ✅ |
| Web Search Guard (block PII in outbound search) | — | ✅ | ✅ |
| **Admin** (full breakdown in [Admin pages by tier](#admin-pages-by-tier)) |
| AI configuration / Security / Platform services / Licence & features / Languages pages | ✅ | ✅ | ✅ |
| User & group management (People page) | ✅ | ✅ | ✅ |
| System agents / Usage & monitoring / Compliance / Support inbox / Appearance / Product Website pages | — | ✅ | ✅ |
| Beta features | — | ✅ | ✅ |
| Theme choice per person (Light, Dark, System, colour theme) | ✅ | ✅ | ✅ |

Legend: ✅ available · — not available

The **MCP Server Marketplace** is an Enterprise beta and a *later
implementation* — treat it as on the roadmap rather than fully stabilised. It
lives under **Admin → MCP → MCP servers**; a server administrator
also gets its **Server-wide** tab there.

## Admin pages by tier

Admin pages are gated by the install's **resolved tier**. The gate
reads the real tier (there is no super-admin elevation in
`LicenseContext.hasTier`), so a Community install shows the limited set even to
its own operator. Pages above the tier are **hidden** from the Admin menu — not
shown locked.

| Admin page | Community | Enterprise+ |
|-----------|:---------:|:-----------:|
| AI configuration | ✅ | ✅ |
| People (users and groups), Security, Privacy Shield, Sign-in & SSO | ✅ | ✅ |
| Access (Who gets it, What the organisation may use) | ✅ | ✅ |
| Platform services (Defaults for new organisations, Connected apps; Email on Enterprise; Transcription with the `meeting_notes` feature) | ✅ | ✅ |
| Modules | ✅ | ✅ |
| Licence & features (Server licence, Feature switches) | ✅ | ✅ |
| Languages | ✅ | ✅ |
| System agents (the server's built-in agents; an organisation's agents are built in Studio → Agents) | — | ✅ |
| Guardrail library | — | ✅ |
| Usage & monitoring (Overview on every tier; the other tabs need `advanced_usage_monitoring`) | Overview | ✅ |
| Compliance | — | ✅ |
| Support inbox | — | ✅ |
| Appearance (default theme, icon packs) | — | ✅ |
| Product Website, Website Analytics, Release Notes (cloud only) | — | ✅ |

**Subscriptions** is a Bee Flow Cloud operator surface — it's cloud-only and
never appears on a self-hosted install, so it carries no tier flag.

Community keeps the **Platform services** page on purpose: an operator needs it to
wire up OAuth credentials — without it the free built-in integrations couldn't
be configured. The gate lives in
[`agent-hub/src/components/admin/dashboard/adminTabs.ts`](https://github.com/Bee-Flow/Bee-Flow/blob/main/agent-hub/src/components/admin/dashboard/adminTabs.ts)
(`minTier` per tab, enforced in `canOpenAdminTab`).

## Feature-flag names

The server enforces premium features via `requireLicenseFeature(name)`. Names
you'll see in 403 responses:

| Flag | Min tier | Routes / surfaces |
|------|:--------:|--------------------|
| `voice_chat` | Enterprise | Realtime voice chat (Voxtral STT/TTS), `/ai/voice` |
| `webpages` | Enterprise | AI-built static webpages, `/api/webpages` |
| `automations` | Community | No-code automation builder, `/api/automation*`. Personal use is free; a GA beta that's Community-exempt from the beta tier floor |
| `agent_routines` | Community | Cowork items that run as an agent (`/api/cowork` with an `agentId`). Free personal use; GA beta, Community |
| `automation_sharing` | Enterprise | Sharing automations across a team. **Reserve gate** — pins the paid collaboration boundary for the free builder; no route consumes it yet |
| `approvals` | Enterprise | Approvals — the human decision surface for paused automations and App Studio apps. Gates BROWSING: `GET /api/automation/approvals`, `/approvals/facets`, `/approvals/directory`. **Deliberately does not gate** `GET /approvals/:id`, `POST /approvals/:id/decide`, `POST /approvals/:id/withdraw`, the approval's attachment download, or the legacy `POST /api/automation/runs/:runId/approve-step` — a lapsed or downgraded licence must still be able to finish approvals already pending, or the paused runs behind them would be stuck for good |
| `automation_import` | Enterprise | [n8n and Power Automate file imports](../features/automations.md#other-workflow-tools) are disabled in this release, including on Enterprise. [Import from Windmill](../features/automations-import-windmill.md) uses `POST /api/automation/import/windmill/upload`, `POST /api/automation/import/windmill/remote` and `GET /api/automation/import/windmill/inventory`. Each route checks the licence. After a licence lapse you can still read a draft's report (`GET /api/automation/:id/import-report`) and mark items as handled (`POST /api/automation/:id/import-report/acknowledge`). The activation checks still apply. Community includes manual building, native Bee Flow JSON import and creating private blocks from OpenAPI. |
| `meeting_notes` | Enterprise | Transcription + summarisation, `/api/transcriptions`, `/api/meet-bot`. GA (no longer beta): on for every organisation on an Enterprise install without an opt-in |
| `notebooks` | Enterprise | Per-user research notebooks, `/api/notebooks` |
| `projects` | Enterprise | Projects / team workspaces (the **Projects** place in the sidebar + `/api/projects`) |
| `blueprint_packaging` | Enterprise | Packaging a Solution (Blueprint export, publish, upgrade) **and** the Dev / UAT / Production pipeline: `/api/projects/:id/{stages,releases,deployments,release-and-deploy,variables,parts}`. Applied per route on top of `projects`; the Production approval gate also needs `approvals` (only when it is switched on). **Deliberately not gated** (the drain exemption, `/api/solution-stages`): reading a stage, switching parts on and off, pause and resume, non-steering variable values and detach, plus deciding approvals already pending — a lapsed licence must never strand a stage that already runs in production. See [Solutions → Stages and deployments](../studio/solutions.md#stages-and-deployments) |
| `pii_tokenize` | Enterprise | Privacy Shield "Tokenize & round-trip" PII action; community PUT clamps `piiDetectionAction` to `block` server-side |
| `web_search_guard` | Enterprise | Privacy Shield Web Search Guard toggle + category filter; community PUT force-disables it server-side |
| `advanced_usage_monitoring` | Enterprise | Usage & Monitoring tabs other than Overview — Adoption, Safety, Integrations, Feedback, Terminations. Gates `/api/usage/{adoption,guardrails,integrations,azure-services}/*`, `/api/feedback`, `/api/terminations`. See [Usage & adoption](../admin/usage-and-adoption.md) |
| `kb_query_log` | Enterprise | Opt-in log of questions, retrieved passages and answers per knowledge base, for quality review by the KB managers. Gates the KB log routes, the Compliance Center views and the Studio/automation log steps; reading and deleting for GDPR and retention is not gated by it |
| `sanctions_screening` | Enterprise | Screening names against the imported EU, UN, Dutch, OFAC and UK sanctions lists and the PEP function check: the `sanctions_*` tools (automation steps, agents) and the App Studio step `sanctions_screen`. Also needs the `sanctions-lists` integration, which an organisation admin switches on (off by default). The platform admin's list status page is not gated by it. See [Sanctions lists](../integrations/sanctions-lists.md) |
| `compliance_hub_gdpr` | Enterprise | `/api/compliance`, guardrail audit log export, DSR flows |
| `compliance_hub_aia` | Enterprise | AI Act compliance hub |
| `sso_saml` | Enterprise | Sign-in with Google or Microsoft (OpenID Connect). The name is historical: [there is no SAML sign-in](../api/auth.md#saml-not-implemented) |
| `guardrails_dlp` | Enterprise | DLP rule editor + enforcement |
| `integrations` | Community | All built-in integrations (Google, Microsoft, AI generation, third-party, Nextcloud). **Capability marker, not a route gate** — integration tool usage in chat is ungated by design (`server/core/integrations/integrationTools.js` gates only on OAuth/credentials + org/user toggles) |
| `mcp_marketplace` | Enterprise | MCP Server Marketplace (an Enterprise beta, later implementation). Gates installing and managing MCP servers (the organisation's MCP library and the server-wide `/ai/mcp-servers` routes). Using the tools of a server that is already installed is not tier-gated: it is granted like any other integration |
| `nextcloud_oauth` | Community | Sign-in to Bee Flow from the Nextcloud App Store app + Nextcloud OAuth |
| `custom_themes` | Enterprise | Organisation-level custom branding and themes (a beta feature) |
| `white_label` | Full | Branding overrides (logo, colours, domain) |
| `license_issuance` | Full | Sub-licence minting |

Community-tier features (`chat_basic`, `kb_local_small`, `kb_unlimited`,
`nextcloud_basic`, `nextcloud_oauth`, `multi_user`, `skills`, `automations`,
`agent_routines`) are still passed through `requireLicenseFeature` at their mount
sites — the gate is a no-op because the feature lives in `TIER_FEATURES.community`.
The `integrations` flag is a **capability marker** rather than a mounted gate:
built-in integrations are deliberately ungated at runtime, and the flag exists so
the UI/docs can reference it and so the community feature tests
(`server/license/tiers.test.js`, `communityEnforcement.test.js`) fail loudly if
a future change ever tries to move them behind Enterprise. Beta
features (the `BETA_FEATURES` registry) generally require Enterprise or
higher: on a Community install every `requireBetaFeature(...)` call
short-circuits to a 403 with
`{ error: 'feature_locked', reason: 'beta_requires_enterprise', required:
'enterprise', upgrade_url: … }` so the UI can route the user to the right
CTA. **The exception is a GA entry whose licence feature lives in Community:**
`automations`, `agent_routines`, `learning_center` and `skills` are exempt from
the beta tier floor and work on a Community install
(`server/core/entitlements/betaFeatures.js` returns them below the floor).
`meeting_notes` and `advanced_analytics` are GA as well, but their licence
features are Enterprise, so GA only removes the per-organisation opt-in there; a
Community install still does not get them. Super-admins bypass the tier check
(same exemption that already exists for licensed-feature gates).

## Limit enforcement

With Community uncapped, no limit currently fires for unlicensed installs.
The enforcement plumbing is still in place so paid tiers (or future custom
plans) can impose caps:

| Limit | Where it fires | What you see |
|-------|----------------|---------------|
| Users | `POST /auth/users` and the NC sync job | UI shows "Tier limit reached"; sync skips new users (only fires when a custom plan sets `max_users` > 0) |
| Agents | `POST /api/agents` | UI shows "Tier limit reached" |
| Messages / mo | `POST /api/chat` | 402 Payment Required, `error: "tier_limit"` |
| KB count | `POST /api/knowledge` | 402 |

Counters reset on the first day of each calendar month at 00:00 UTC.

## Picking a tier

| Need | Suggested tier |
|------|----------------|
| Free self-hosted core — chat, KB, agents, skills, **all built-in integrations**, the **no-code automation builder + scheduled agent runs (Cowork)** (personal use), and the Nextcloud connector (incl. signing in from the NC App Store app) | Community |
| Team that wants **collaboration** on top of the free builder (sharing automations across a team, **Projects** team workspaces), the MCP Server Marketplace, the rest of Studio (voice, webpage creation, notebooks, meeting notes), the advanced Privacy Shield modes (tokenize PII, web-search guard), the paid admin tabs (System agents, Monitoring, Compliance, Support, Appearance, Product Website), the remaining beta features, or compliance (SSO, GDPR/AI-Act) | Enterprise |
| Reseller / private-label deployment | Full |

Custom plans (e.g. capped seats, specific feature sets) are available —
contact [tomkooy@beeflow.nl](mailto:tomkooy@beeflow.nl).

## Legacy Pro tier

Earlier versions of Bee Flow exposed a paid **Pro** tier that gated
automations, voice, meeting notes, knowledge-base expansion and similar
features. That tier has been retired and those features now ship in
**Enterprise**.

For backward compatibility, existing licences carrying `tier: "pro"` —
whether JWT-signed, admin-issued blobs, or Stripe subscription rows — are
still accepted and silently resolved to `enterprise`. Paying Pro
customers therefore retain everything they had and pick up the additional
Enterprise capabilities (compliance hub, SSO, etc.) at no extra step. The
mapping lives in
[`server/license/tiers.js`](https://github.com/Bee-Flow/Bee-Flow/blob/main/server/license/tiers.js)
as `LEGACY_TIER_ALIAS`.
