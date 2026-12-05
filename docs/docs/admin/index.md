---
title: Admin
---

# Admin

Org-admin operations live in **Admin**, the third workspace of the app next to Chat and Studio (the switch in the header). It has two sides: **Organisation**, the organisation's own pages (people, settings, access, usage and compliance), and for a platform admin **Server**, the pages of the whole server. A platform admin picks the organisation to work on at the top of Admin; an organisation admin always works on their own. This section is the reference for what each panel does.

URL inside Bee Flow: `/app/admin`. The former Settings addresses (`/app/settings/organisation/…`, `/app/org-settings/…`) forward to the matching admin page.

## Who is an admin

There are two admin levels, the same on Bee Flow Cloud and on a self-hosted server:

| Level | What they can do | How someone becomes one |
|-------|------------------|-------------------------|
| **Organisation admin** | Manage their organisation: its settings, users, groups, access and audit. | Their **Organisation Role** is Organisation Admin in their own organisation, set under [Users & groups](users-and-groups.md). Whoever signs up and creates an organisation becomes its organisation admin. A group of an organisation can also carry admin rights; its members administer that organisation. |
| **Platform admin** | Everything that applies to the whole server: AI configuration and provider keys, integrations, modules, appearance, languages, the server licence, and every organisation on it. | The operator account `admin`, created at first setup (the setup page, or `INIT_ADMIN_PASSWORD`), is one. A platform admin makes another account one under **Admin → People**: edit (or add) the person and turn on **Platform administrator**. |

An organisation admin is never a platform admin, also not on a self-hosted server with a single
organisation, and administers only their own organisation (or one whose admin group they are in).
Being an ordinary member of a group of another organisation gives no admin rights there.

### Appointing a platform admin

Under **Admin → People**, a platform admin edits the person and turns on
**Platform administrator**, in the section **Whole server** of the form, below the organisation
role. The form asks for confirmation and names the person; the change applies when you save.
Only a platform admin sees this switch: an organisation admin cannot set or clear the platform
role, also not for a member of their own organisation (the server refuses it). Nor does an
organisation admin manage the account of a platform admin who is a member of their
organisation: its password, two-factor reset, status, avatar and deletion are for a platform
admin, and the user list offers an organisation admin no actions on that row.

In the user list a platform admin carries a **Platform admin** marker, next to their
organisation role. The organisation role belongs to the organisation the list shows them under.

Turning the switch off withdraws the role. Turning it off for yourself asks first, because it
ends your own access to the settings of the whole server. The operator account `admin` always
stays a platform admin, and the server keeps the last active platform admin: it refuses to take
the role away from, suspend or delete that account, and the panel shows why.

The same through the API: `PUT /auth/users/<id>` with `{"role": "admin"}` (or `{"role": "user"}`
to withdraw it), as a platform admin.

## The Admin workspace

`/app/admin` opens Admin. Its menu lists **pages**, on two sides: **Organisation** and, for a
platform admin, **Server**. Each side is one flat list of pages under a few headings; a page
with several parts shows them as **tabs** at the top of the page.

**Organisation**:

| Heading | Pages (tabs) |
|---------|--------------|
| **Workspace** | Organisation (Organisation info, Licence & usage), People (Users, Invitations, Groups, Organisation roles), Projects, Learning Center, Usage & monitoring (Overview, Adoption, Spend, Feedback, Activity, Terminations, Reported problems) |
| **AI & agents** | Knowledge bases, Chat & models (Models, Conversations, Memory), Meetings, Cowork |
| **Security & access** | Access (Who gets it, What the organisation may use), Security (Preferred sign-in method, Encryption), Privacy Shield, Compliance |
| **Connections** | Integrations (Integration status, Folders from OneDrive and Nextcloud, Automations), MCP (MCP servers, MCP client access), Nextcloud, Microsoft 365, GitHub sync |

**Server**, for a platform admin only:

| Heading | Pages (tabs) |
|---------|--------------|
| **AI & agents** | AI configuration (Providers, Models, Search & retrieval, Direct chat, Setup status), System agents |
| **Identity & access** | Organisations, Roles & permissions (Server roles, Permissions), Sign-in & SSO, Guardrail library |
| **Connections** | Platform services (Defaults for new organisations, Email, Transcription, Connected apps, Sanctions lists), MCP servers, Nextcloud instances |
| **Platform** | Licence & features (Server licence, Feature switches), Modules, Appearance (Look, Icon packs), Languages |
| **Operations** | Support inbox, Subscriptions (Plans, Organisations, Licence grants, Sign-ups, Promos, Stripe, Audit) |
| **Website** | Product Website, Website Analytics, Release Notes |

The organisation's agents are not in Admin: they are built and managed in **Studio → Agents**.
Only the server's own **System agents** are an Admin page.

You only see the pages and tabs you may open and that apply to the organisation: one for
something the organisation does not have (no Nextcloud bound, no Microsoft set up on the server,
a feature outside its plan) is left out, several Server pages need an Enterprise licence, and
Subscriptions and the three Website pages exist on Bee Flow Cloud only. On a self-hosted server
**Licence & usage** is not an Organisation tab: the licence is the whole server's, under
**Licence & features**.

The tab is in the URL, so every page can be bookmarked or linked:
`/app/admin/<page>/<tab>`, for example `/app/admin/people`,
`/app/admin/organisation/conversations`, `/app/admin/ai-config/retrieval` or
`/app/admin/integrations/transcription`. Old addresses (`/app/admin/security/users`,
`/app/admin/organisation/meeting-templates`, `/app/settings/organisation/…`) still open the
page they moved to.

On a phone Admin is not available; the organisation's settings are in the app's own
Settings there.

In this documentation a path names the page and the tab as they are labelled:
**Admin → Nextcloud** is the Nextcloud page, and **Admin → Platform services → Transcription**
is the Transcription tab of the Platform services page. The side and the heading are not part
of the path.

## Pages

<div className="bf-grid">

-    [Users & groups](users-and-groups.md)

    User management, NC sync mode, manual invites, waitlist, signup settings.

-    [Nextcloud integrations](nc-integrations.md)

    Org-level integration toggles + per-group overrides ("enable wins").

-    [Organisation settings](organisation-settings.md)

    Branding, defaults, integrations, Licence & usage, the preferred sign-in method.

-    [Usage & adoption](usage-and-adoption.md)

    The Adoption report: who uses AI, where it goes, what was built in Studio (Enterprise).

-    [Beta features](beta-features.md)

    Feature flags — enable upcoming features per-org.

-    [Audit & compliance](audit-and-compliance.md)

    Guardrail events, GDPR archive, audit log export (Enterprise+).

-    [Chat signals](chat-signals.md)

    Optional counts that show whether the Privacy Shield works in chat (off by default).

</div>

## Quick reference

| Task | Where |
|------|-------|
| Invite a user | [Users & groups](users-and-groups.md) |
| Turn off Nextcloud Mail for one Nextcloud group | [NC integrations](nc-integrations.md) |
| Apply a licence key (self-hosted) | Admin → Licence & features → Server licence ([details](../licensing/apply.md)) |
| Give a beta feature to one group | [Beta features](beta-features.md) |
| Export the last 30 days of guardrail events | [Audit & compliance](audit-and-compliance.md) |
| Set up single sign-on (Google or Microsoft) | Admin → Sign-in & SSO (Enterprise+); the organisation's preference is [Preferred sign-in method](organisation-settings.md#preferred-sign-in-method) |
| Configure a custom domain (white-label) | [Organisation settings](organisation-settings.md) → Branding (Full tier) |
| Lock Studio so users can't create their own agents | [Organisation settings](organisation-settings.md) → Studio policy |
| See how many people use AI and where it goes | [Usage & adoption](usage-and-adoption.md) |
| Stop the AI from reading or answering support messages | [Support inbox: AI replies](#support-inbox-ai-replies) |
| Delete website contact-form messages after a fixed term | [Support inbox: retention](#support-inbox-retention) |

## Support inbox: AI replies

The company support inbox (**Admin → Support inbox →
Settings → AI behaviour**) collects the messages from the website contact form and the
tickets people open in the app. **AI replies** decides what the AI does with them:

| Setting | What happens |
|---------|--------------|
| **Answer automatically** (default) | The support agent answers the customer, searching the knowledge bases it was given, and hands the ticket to staff when it is not confident. |
| **Draft for staff** | The agent writes a reply as an internal note that only staff see. Nothing is sent to the customer until a staff member replies. |
| **Off** | No message text goes to an AI model: no reply, no knowledge-base search, no automatic tags. The ticket goes straight to staff with the note "AI replies are off for this inbox", and staff are notified as usual. |

Only a platform admin can change it. The setting is for this company inbox only; a mailbox
inbox in the Support studio keeps its own reply mode. The **Test reply** preview on the Agent
page still asks the model, with the text you type there.

## Support inbox: retention

By default the company support inbox keeps every ticket. To delete website contact-form
messages after a fixed term, set `SUPPORT_THREAD_RETENTION_DAYS` on the server (for example
`365` for 12 months after the last contact) and restart it. Once a day the server then deletes
the tickets whose last message (or, without any message, whose creation) is older than that,
with their messages, attachment details and audit rows.

The ticket's own audit rows go too, on purpose: they hold the sender's IP address and browser
details, and keeping them after the ticket is gone would keep that personal data with no end
date (data minimisation). Before this setting existed, audit rows were kept when a ticket was
deleted.

Only tickets from people who are not a customer are deleted: tickets with no organisation and
no signed-in account, which is what the website contact form produces. Tickets people open in
the app, and every mailbox inbox in the Support studio, stay. Tickets are deleted in batches;
each batch adds one line to the support audit log (`retention_purge`, in the same transaction
as the delete) with the number of tickets and the term, never who they were from. It sits in
the company inbox's scope, like the audit rows it replaces. See
[Environment variables](../self-hosting/env.md).

## Admin audit trail

Every admin action is logged in `admin_audit_events` (Enterprise+). The trail records: who, what, when, before/after JSON. Queryable through the same audit page as guardrail events.
