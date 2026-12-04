---
title: Integrations
---

# Integrations

Bee Flow ships connectors for ~30 external services. Each integration exposes one or more **tools** to the agent — a tool is a typed function call the model can issue.

This page is the catalog. Click into each integration for tool lists, OAuth scopes, env vars, and troubleshooting.

## Catalog

### Nextcloud (11)

Available via the [Nextcloud connector](../connector/index.md). The 11 integrations map 1:1 to `nextcloud-*` tool files in the server.

| Integration | What it does |
|-------------|--------------|
| [Files & WebDAV](nextcloud.md) | List, search, read, upload, share files |
| [Mail](nextcloud-mail.md) | Read, draft, send mail via Nextcloud Mail |
| [Calendar](nextcloud-calendar.md) | List, search, create, update, delete events |
| [Contacts](nextcloud-contacts.md) | Read & search contacts |
| [Deck](nextcloud-deck.md) | Boards, stacks, cards, labels, comments |
| [Talk](nextcloud-talk.md) | Rooms, post messages, react |
| [Notes](nextcloud-notes.md) | Plain-text / Markdown notes |
| [Tasks](nextcloud-tasks.md) | VTODO via CalDAV |
| [Activity](nextcloud-activity.md) | Read-only feed of recent file changes |
| [Notifications](nextcloud-notifications.md) | List & dismiss notifications |
| [User Status](nextcloud-status.md) | Get / set availability + custom message |

### Productivity suites

| Integration | What it does |
|-------------|--------------|
| [Google Workspace](google.md) | Gmail, Calendar, Drive, Docs, Keep, Contacts, Groups |
| [Microsoft 365](microsoft.md) | Outlook (RW + RO), MS Calendar, MS Contacts, OneDrive |
| [Teams meeting notes setup](teams-meeting-notes.md) | Teams meetings into Meeting Notes: permissions, admin consent, Teams settings, built-in tests |

### DevOps / collab

| Integration | What it does |
|-------------|--------------|
| [GitHub](github.md) | Repos, issues, PRs, code search |
| [YouTrack](youtrack.md) | Issue search, create, comment |
| [SignRequest](signrequest.md) | E-signatures |
| [Fireflies](fireflies.md) | Meeting transcripts |
| [Gamma](gamma.md) | AI-generated presentations |

### Business systems

| Integration | What it does |
|-------------|--------------|
| [vPlan](vplan.md) | Read planning, capacity, resources, orders & time tracking (read-only) |
| [Firebird database](firebird.md) | Read a Firebird database such as Syntess Atrium with SELECT queries (read-only) |
| [Frappe CRM](frappe-crm.md) | Read and update leads, deals, contacts, organisations, tasks and notes in Frappe CRM |
| [2BA](twoba.md) | Article data and net purchase prices from your 2BA condition files; upload condition files |
| [Sanctions lists](sanctions-lists.md) | Screen names against the EU, UN, Dutch, OFAC and UK sanctions lists and check PEP functions, on your own server |

### Social / messaging

| Integration | What it does |
|-------------|--------------|
| [LinkedIn](linkedin.md) | Posts, after approval |

### Search & content

| Integration | What it does |
|-------------|--------------|
| [Web search](web-search.md) | Serper (Google) or Tavily |
| [Maps](maps.md) | Google Maps |

### AI modules (built-in, no external auth)

| Integration | What it does |
|-------------|--------------|
| [AI modules](ai-modules.md) | Agent Search, Image Gen (Google or Azure), Video Gen, Music, TTS, Transcription |

## Three-layer access control

Integrations are gated at three layers, in order:

```
1. User-level    — has the user connected the OAuth, or supplied an API key?
2. Org-level     — is the integration enabled in the org's enabledIntegrations list?
3. Group-level   — has any of the user's groups disabled it?
```

The rule for level 3 is **enable wins** — a user gets access if **at least one** of their groups still allows it. If every group the user belongs to disables an integration, the integration is denied for that user.

## Auto-enabled apps

These integrations are implicitly available to every user unless explicitly disabled at the org or group level (no opt-in needed):

```
agent-search, workspace, image-gen, music-gen, video-gen, elevenlabs,
google-maps, linkedin, github, google-contacts, google-keep, outlook,
outlook-readonly, ms-calendar, onedrive, ms-contacts, google-groups,
nextcloud, nextcloud-calendar, nextcloud-contacts, nextcloud-deck,
nextcloud-notifications, nextcloud-talk, nextcloud-tasks, nextcloud-notes,
nextcloud-activity, nextcloud-status
```

Some of these still require user OAuth (e.g. Google) — they're "auto-enabled" in the sense that the org/group filter doesn't block them; the per-user authorisation gate is separate.

## How to connect a tool to an agent

Three ways:

1. **All tools** (default for new agents) — agent sees every tool the user has access to.
2. **Per-agent allow-list** — in **Studio → Agent designer**, pick exactly the tools this agent can call.
3. **Per-tool denylist** — block specific tools at the agent level. Useful when you want a customer-support agent that *can't* read Files but *can* read Mail.

## How org admins control access

In **Admin dashboard → Security & access → Access → Grants** and **Admin dashboard → Connections → Integration status** an org admin can:

- Grant an integration to the whole organisation or to a group (**Admin dashboard → Security & access → Access → Grants**)
- For the Nextcloud integrations: switch each one on or off org-wide and disable it for specific Nextcloud groups (**Integration settings**)

Users can only narrow their own Nextcloud access, never re-enable what the organisation switched off.

[Read more →](../admin/nc-integrations.md)
