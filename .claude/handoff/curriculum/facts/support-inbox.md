# Fact sheet — Support inbox (audience: support staff on the platform)

Read from the working tree on `feat/learning-center-2` (2026-12-10). Strings from
`server/i18n/defaults/en/support.js`, `admin_nav.js`, `settings.js`.

## 0. Who can see it — NOT a member feature

- The only reachable support inbox is the **admin dashboard tab "Support inbox"**
  (`components/admin/dashboard/adminTabs.ts`: `id: 'support'`, `perm: ['admin_support']`,
  `scope: 'instance'`, `superAdminOnly: true`, `minTier: 'enterprise'`), description
  *"Questions and requests from customers, in one inbox."* Panel: `components/support/SupportInboxPanel.tsx`,
  API `/api/support` (staff routes enforce `admin_support`).
- **Support Studio** (the tenant inbox, `/api/support-inbox`, `components/admin/Studio/SupportStudio/`)
  is **no longer a Studio section** (`studioSections.ts`, `studioApps.test.jsx`): its components ship
  for the guided demo only. Nothing for an ordinary organisation member.
- Lesson gate: `{ "permission": "admin_support" }`. The tab additionally needs a platform (super) admin
  and an Enterprise tier; a lesson gate cannot express those two.
- Member side: users write in from **Settings → Help & Support** (`settings.help_support`), statuses there
  read *Reply from Bee Flow* / *Waiting on Bee Flow*. *"Describe what you need help with. The Bee Flow AI assistant will reply first and hand off to a human if needed."*

## 1. Where tickets come from

*"Tickets arrive from the Help button inside the app and from the contact form on the website. Mail from a connected mailbox shows up here too."*
Mailbox card: *"The inbox has no mailbox of its own."* / *"No mailbox is feeding this inbox."*
**Disconnect mailbox**: *"{count} tickets that came in over that mailbox will be permanently deleted, together with their messages and history. Tickets from the website form and from inside the app are untouched. This cannot be undone."*

## 2. Statuses and views

Statuses: **Open**, **AI replying**, **Awaiting agent**, **Awaiting user**, **Resolved**, **Closed**.
Views (`SupportThreadList.tsx`): **Active ({count})** = open + AI replying + awaiting agent + awaiting user;
**Follow-up ({count})** (only when there are any: tickets a linked issue moved under, nobody followed up yet; **Mark followed up**);
**Awaiting ({count})** = awaiting agent; **Sent ({count})** = awaiting user; **Resolved ({count})**; **All**.
Search: *"Search subject or email..."*. Bulk: *"{count} selected"*, **Resolve**, *Set priority…*, *+ tag*.

## 3. Replying

- Reply: *"Reply to the customer…  (type / for templates)"* → **Send reply**.
- Internal note: *"Internal note (only visible to staff)…"* → **Save note**.
- Templates (canned replies) with variables like `{{requester_name}}`, substituted on send.
- Outbound failure: *"Outbound email failed for one of the messages in this thread."* … *"— the customer has not been told."*
- Remote pictures are not loaded: *"Pictures from the web are not loaded, so the sender cannot see that you opened this message."* **Show images**.
- CSAT: *"Customer rated {score}/5"*.

## 4. AI settings (Settings → tabs Agent, AI behaviour, Insights, SLA, Tags, Templates)

- **AI replies**: **Off** / **Draft for staff** / **Answer automatically**. Hint: *"For messages from the website contact form and in-app tickets. Off: no message text goes to an AI model; staff read and answer every message."*
- **Auto-resolve confidence threshold**: *"When the AI signals it fully resolved an issue and the top knowledge-base match scores above this, the thread is marked resolved and the customer gets a confirmation + CSAT email."*
- Read-only lookups for the support agent (customer profile, organization, subscription status, recent threads, knowledge base): costs more per reply.
- **SLA policies**: *"First-response and resolution targets per priority (in minutes). Threads that breach are flagged and the assignee is notified. The clock pauses while a thread is waiting on the customer."*
- **Tag taxonomy**: tags the AI may auto-assign and staff can apply.

## 5. Development issues (YouTrack) and team chat

- **Attach issue** / *"Search issues, or paste an issue number like BFSF-441"*; *"No issues attached. Search before creating one — the bug may already be filed."*
- Create: *"Issue title — describe the problem, not the customer"*; *"What goes wrong, in your own words. Don't quote the customer — the ticket reference and a staff-only link are added for you."*
  *"The customer's name, address and organisation never reach YouTrack."*
- Detach: *"The issue itself stays in YouTrack."*
- Team chat webhook (**Tell the team in chat**): events *A new ticket arrives*, *A customer replies*, *An SLA is breached*, *A ticket is escalated to engineering*, *A linked issue is resolved*; at most one message per ticket every ten minutes. **Also send the ticket subject** is off by default (a subject often carries a name); when on, it is still checked for personal data.
