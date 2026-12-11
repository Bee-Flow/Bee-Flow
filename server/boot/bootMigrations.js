// @typecheck strict
/**
 * The boot migration ladder — ONE list, two callers.
 *
 * Until this extraction these migrations lived as loose setImmediate blocks in
 * startupTasks.js. That had two consequences that were both observed in
 * production:
 *
 *   1. `npm run db:migrate` did NOT run them (migrateDb requires only the store
 *      modules), so the documented upgrade step left exactly this category
 *      behind — data migrations and translation catalogues.
 *   2. A catalogue that was not in the list ran nowhere and nobody noticed:
 *      no error, no red test, just a silently English screen. Eleven of the
 *      twenty-five add-nl catalogues sat on the shelf that way.
 *
 * That is why the lists live here, with one line of explanation per entry,
 * and boot (startupTasks) and the migration runner (migrateDb) run exactly
 * the same function. The registration test on these lists lives in
 * bootMigrations.test.js: a migration file that is registered nowhere or
 * explicitly manual becomes a red test instead of a forgotten file.
 *
 * LEDGER: `schema_migrations` (name, applied_at, checksum) records every entry
 * that succeeded; a registered entry with the same checksum of its file is
 * skipped, a changed file runs again, and `--force` runs everything. Everything
 * here stays idempotent: an existing installation runs the ladder fully once
 * on the first boot with ledger and then records it; two replicas booting at
 * the same time may both run the same entry. The NL catalogues deliberately
 * run AFTER one another — read-modify-write of the same 'nl' row (see
 * add-nl-cowork).
 *
 * The same table is the ledger of the store schemas: one row per store init,
 * named `store:<tag>`, with the keys of the schema statements it applied
 * (stores/lib/ddlLedger.js). stores/lib/ddlLedgerTable.js owns the table's
 * DDL; readLedger below asks it for the table instead of creating its own.
 */

'use strict';

/**
 * Loose data migrations (server/migrations/<name>.js with an up()).
 * Each idempotent; the reason is stated so that nobody "cleans them up".
 */
const LOOSE_MIGRATIONS = [
    'microsoft-sso-hardening-2026-10',
    // Vouwt subscription_plans.allowed_mcp_servers in allowed_integrations en
    // verhuist legacy mcp:<id>-grants; no-op zodra beide leeg zijn.
    'mcp-as-integration-2026-06',
    // Compliance Hub as flag grandfather: append compliance_hub_gdpr to
    // existing pro/enterprise plans so that no customer loses the hub.
    'compliance-plan-flag-2026-09',
    // Moves bare prompt tasks to Cowork; both runners tick every 60s,
    // so the two tables must not stay alive at the same time.
    'prompt-tasks-to-cowork-2026-08',
    // The agent-linked tasks (the old "agent routines") follow: Cowork runs an item as an agent, ai_tasks is unwritten.
    'agent-tasks-to-cowork-2026-10',
    'cowork-conversation-origin-2026-11', // Cowork's own conversations out of the chat history, only where demonstrable
    // The stored word "routine" becomes "automation" (logs, grants,
    // knowledge-base provenance, playbooks, tool key). After the previous one: an old
    // ai_tasks row is recognised by its Cowork twin and labelled "cowork".
    'routine-to-automation-2026-10',
    // Learning Center progress follows the lessons that were renamed from "routine" to
    // "automation" (lesson, exercise, course and badge ids).
    'learning-routine-ids-2026-10',
    // Website pages: the demo block and /demo links from "routines" to "automations".
    'cms-routine-demo-2026-10',
    // Ruimt het schema van de vier gepensioneerde verticals op; laat het
    // consent-ledger staan.
    'drop-retired-features-2026-08',
    // Repareert org-oprichters die op pending/waitlist bleven hangen.
    'fix-org-admin-approval-status',
    // Zorgt dat er precies één default org-plan bestaat (BFSF-226).
    'default-org-plan-2026-06',
    // Backfillt support_audit_log uit legacy support_thread_events.
    'support-audit-log-backfill-2026-06',
    // BFSF-286: organizations.registration_source toevoegen + backfillen.
    'org-registration-source-2026-07',
    // Seedt org_health_problems voor al-kapotte NC-orgs (ON CONFLICT DO NOTHING).
    'org-health-seed-2026-07',
    // ── U10 grandfathers: existing orgs keep exactly what they can do today ──
    // If USER_FACING_CORE grows, this grants each new id once (config
    // marker bounds it) to all existing orgs; today a deliberate no-op.
    'org-granted-capabilities-2026-09',
    // Stempelt org_mfa_required_<orgId> expliciet 'uit' voor bestaande orgs
    // (A3-leeskant; ON CONFLICT DO NOTHING laat een gezette vlag met rust).
    'org-mfa-required-2026-09',
    // Explicitly stamps org_cowork_shield_<orgId> as 'off' for existing orgs
    // (CW-10 shield flag; the run path only consumes it in a later stage).
    'cowork-shield-flag-2026-09',
    // FRM-08: 'ingevuld door' hoort op een rij die blijft — kolom op
    // automation_runs (90d-retentie), níét op de 8-uurs automation_form_sessions.
    'automation-form-submitter-2026-09',
    // W2: webpages.published_version_id + webpage_versions.source, plus a
    // snapshot+pointer for every page that WAS published. Without this backfill
    // the read path falls back for those pages to the LIVE row — org readers
    // then see work that the owner never published.
    'webpage-published-version-2026-09',
    // Memory overhaul 2026-08: corrects two outdated lines in the SEEDED
    // extractor prompt (system-memory-extractor is set to alwaysUpdate: false,
    // so the .md file never reaches an existing install). Targeted line
    // replacement, operator edits stay; no-op once current.
    'memory-extractor-prompt-2026-08',
    // Memory overhaul 2026-08: deletes memories that were written under a
    // guest_<random> id (no data subject behind that id, so no access or erasure is
    // possible). First memory_sources, then user_memories; 0 rows after the
    // first run. Skips while the table does not yet exist.
    'memory-guest-purge-2026-08',
    // Memory control: wist de plaintext kopie van het chatbericht in
    // memory_sources.message_content (werd nergens gelezen). Idempotent.
    'memory-sources-strip-2026-10',
    // Memory: an earlier backfill labelled extractor rows without evidence as
    // user-written; rows with a memory_sources link go back to inferred.
    'memory-origin-repair-2026-10',
    // BFSF-387: appends "reply language is not a preference" to the seeded
    // extractor prompt (alwaysUpdate: false, so the .md never reaches an
    // existing install). Append-only, operator edits stay; no-op once present.
    'memory-extractor-language-2026-10',
    'memory-extractor-sensitivity-2026-10',
    // BFSF-272 follow-up: merges case-insensitive duplicate agent categories
    // into the oldest row per (org, LOWER(name)), re-points their agents with
    // a rev bump, and builds idx_agent_categories_org_lname in the same
    // transaction. Throws on failure so the ledger does not record it and the
    // next boot retries; a no-op once the index exists.
    'agent-categories-dedupe-2026-09',
    // Workspace / Solution split: classifies pre-split projects (kind NULL)
    // only where the data is unambiguous; the rest stays NULL (listed on both
    // sides) for the owner to classify. Only touches kind IS NULL, so it is a
    // no-op once every row is decided; throws on failure so the next boot
    // retries.
    'project-kind-backfill-2026-09',
    'project-org-backfill-2026-09',       // Org-less projects get their owner's organisation (group-derived members made them '')
    // "Find repeating work" becomes per user: org-scoped feedback rows are
    // rewritten to user:<id> (built/asked survive), their suggestion_json is
    // cut to the template-only allow-list, and org-scoped scans are deleted
    // (they served one person's mail-derived scan to colleagues). Skips a
    // table that does not exist yet; a no-op once no org: rows are left.
    'suggestion-user-scope-2026-10',
    // Which agents may call an agent_call automation became a table
    // (automation_agent_bindings). Binds an active agent_call automation to the
    // agents its OWNER already chose per agent (config.tools.automations or a
    // persona hand-off); everything else stays unbound, so nothing gets wider.
    // Runs once: the ledger records it, and a marker table written together with
    // the inserts holds even when the ledger replays it (changed checksum,
    // unreadable ledger, --force), so an owner who unlinks an agent later never
    // gets it back. Throws while a table is missing, so the next boot retries.
    'automation-agent-bindings-backfill-2026-10',
    // The Component Designer was removed: drops "component_designer" from every
    // org's org_granted_capabilities (and from the column DEFAULT) and deletes
    // the system-component-designer agent row. A no-op once neither is there.
    'drop-component-designer-2026-10',
    // Renumbers conversation_messages rows that share a seq (in read order)
    // and builds the unique (conversation_id, seq) index CONCURRENTLY.
    'conversation-messages-seq-unique-2026-10',
    // Strips from every organisation's default groups the ids that are not its
    // own group or a plain global group (no admin permission, role or orgRole).
    'org-default-groups-cleanup-2026-11',
    // SSO sign-in resolves by (provider, subject): creates sso_identities and
    // records the subject of accounts whose id already names it (no-credential
    // rows only). ON CONFLICT DO NOTHING, so a rerun adds nothing.
    'sso-identities-2026-11',
    'skills-agent-only-category-2026-11', 'cowork-owned-automations-backfill-2026-12', 'bing-search-retired-2026-12', 'web-search-depth-2026-12', 'sso-account-provider-2026-12', 'conversation-legacy-copy-cleanup-2026-12', 'project-scope-keys-2026-12', 'support-inbox-tokens-vault-2026-12', 'pii-vault-search-key-2026-12', 'ai-provider-keys-sealed-2026-12', 'scope-member-grants-2026-12', 'private-message-keys-2026-12', 'automation-run-seal-2026-12', 'meeting-audio-seal-2026-12', 'storage-object-seal-2026-12', 'transcript-fields-seal-2026-12', 'cowork-seal-2026-12', // (cowork-seal: Cowork content in clear (an item's instructions and last result, a run's answer, review, activity and context, the prompt and last result of ai_tasks) is sealed under the owner's key, compare-and-set per row; an owner whose key cannot be had now is skipped and counted, failed rows make the entry run again) (transcript-fields-seal: the title, tags, action items, decisions and questions of meeting notes are sealed under the organisation's key where it encrypts transcripts, and every note gets its clear action counters; compare-and-set per row, an organisation without its key now is skipped and counted, failed rows make the entry run again) (storage-object-seal: files stored in clear before they were sealed (app files, run files, form uploads, chat files, images) are read back from the tables that name them, sealed under the scope they belong to after a round-trip check and verified by reading them back; a zero-knowledge owner without a session is skipped and counted, an object over STORAGE_SEAL_CONVERSION_MAX_MB is skipped, unreachable object storage or any other failure makes the entry run again) (meeting-audio-seal: meeting recordings stored in clear (the object-storage copy and this pod's saved-recordings copy) are sealed under the note's scope key as a chunked stream, one at a time; each row is marked once both copies are known sealed; a recording waiting for its key or for object storage is skipped, other failures make the entry run again) (automation-run-seal: automation run history written in clear (step input/output, full outputs) is sealed under the run's scope, compare-and-set per row; a run waiting for a zero-knowledge owner's session is skipped, other failures make the entry run again) (private-message-keys: the private chat messages of members who belong through a group only (written in clear) and of members linked to Nextcloud (rows under the key the server derived for the embed) move to the escrowed key on managed organisations; zk waits for the member's sign-in; failed rows make the entry run again) (scope-member-grants: the people already on a project or an app get its key once, through its escrow (security/scopeMembership.mts); a member without a key pair gets a pending grant their next sign-in fulfils; a scope that fails makes the entry run again at the next start) (support-inbox-tokens-vault: mailbox OAuth tokens sealed under SESSION_SECRET are sealed again with the org vault, compare-and-set per row, an unreadable value left and counted) (pii-vault-search-key: values still in the clear are sealed under the user's escrowed key and every row gets the HMAC-SHA384 search key from the master-key chain; a user without a key fails the entry, retried next start) (ai-provider-keys-sealed: an `ai` config record that still holds a key inline has it moved to its sealed config row) (project-scope-keys: every project of an organisation that has a root key gets its stored key p:<id>:1, the key its content is sealed under today, wrapped under that root key; set-if-absent, converts no data) (web-search-depth: stored web search defaults, once a suggestion per call and now the depth of every search: once, a stored quick mode becomes the full search and the depth is raised to this version's) skills.agent_only (default false) + skills.category, ADD COLUMN IF NOT EXISTS as the store schema; then the automations Cowork made for an item get its cowork_schedule_id, only where the data proves it and their owner has not made them their own (only unmarked rows); then a 'bing' web search provider (Bing Search APIs retired 2025-08-11) becomes node-search with a Serper key, else the default, and the dead Bing key and market are deleted; then users.provider + auto_provisioned for accounts a Microsoft, Google or Nextcloud sign-in or the Microsoft directory sync made before they wrote them: only ids that prove the path, only rows with no password, OPAQUE record or second factor of their own, never over a provider (a rerun changes nothing); then the legacy unencrypted messages_json copy of agent and direct conversations goes: a conversation whose rows mirror it is switched to its rows, the copy of a migrated one is emptied, the rest is left to the background migration and counted
];

/**
 * Dutch translation catalogues. Each entry exports up() that reads the 'nl'
 * blob, merges only missing keys and writes back. RUNNING SEQUENTIALLY is a hard
 * requirement (read-modify-write of the same row).
 */
const NL_TRANSLATIONS = [
    'add-nl-microsoft-identity-translations',
    'add-nl-signup-mfa-reset-auth-translations',
    'add-nl-signup-welcome-neutral-translation',
    'add-nl-login-email-relabel',
    'add-nl-org-registration-source',
    'add-nl-voiceprint-translations',
    'add-nl-approvals-translations',
    'add-nl-solution-membership-translations',
    'add-nl-personal-privacy-shield-translations',
    'add-nl-routines-nodes-translations',
    'add-nl-datatables-translations',
    'add-nl-datatables-nextcloud-translations',
    'add-nl-datatables-spreadsheets-translations',
    'add-nl-forms-answers-translations',
    'add-nl-forms-validation-translations',
    'add-nl-forms-style-translations',
    'add-nl-cowork-translations',
    'add-nl-chat-request-errors-translations',
    'add-nl-studio-fundament-translations',
    'add-nl-dlp-review-translations',
    // ── The eleven from the shelf (U6) ────────────────────────────────────────
    // Catalogues that ran nowhere before this ladder: six existed only as a manual
    // script (ran on require and called process.exit — in U6 rebuilt into
    // up() exports), four already exported cleanly but were on no list at all,
    // and builder-redesign was new. The order here is otherwise meaningless: each
    // catalogue fills only missing keys.
    'add-nl-usage-sharing-translations',   // AI-verbruik delen + monitoring-breakdowns
    'add-nl-plan-change-translations',     // Stripe-planwissel + agent-planlimiet
    'add-nl-subscription-translations',    // License & Usage: abonnementskaart, kostenplafond
    'add-nl-settings-translations',        // instellingen, integraties, agent-store, organisatie
    'add-nl-projects-collab-translations', // projecten: gedeelde gesprekken + live feed
    'add-nl-privacy-largescan-translations', // grote-upload PII-scan (fail_open zichtbaar houden)
    'add-nl-connections-translations',     // Settings → Verbindingen + Nextcloud/MCP-kaarten
    'add-nl-gmeet-integrations-translations', // Google Meet-import bij Meeting Notes
    'add-nl-bfsf-sweep-translations',      // geconsolideerde BFSF-bugsweep-strings (2026-07)
    'add-nl-vplan-translations',           // vPlan-integratiekaart
    'add-nl-firebird-translations',        // Firebird-databasekaart
    'add-nl-scaleway-billing-translations', // Scaleway Billing integration card
    'add-nl-builder-redesign-translations', // builder-canvas, stappenlade, mismatch-vragen (Track R)
    'add-nl-builder-values-translations',  // de waarde-editor: lijstkeuze, slotchrome, invoegen (Track R)
    'add-nl-builder-mapping-translations', // geneste data: per item binnen een lijst, AI-koppelen, lege koppelingen in een run
    'add-nl-solution-install-wizard-translations', // de installatiewizard: inhoud, koppelen, toegang (Track O)
    'add-nl-solution-overview-translations', // the Solutions overview: tabs, cards, what could not be read (Track O)
    'add-nl-solution-overview-2-translations', // het Solutions-overzicht, vervolg: zoeken en filteren, lege staat, skills en sjablonen tellen
    'add-nl-topic-rules-translations',     // "is about"-regels in de Condition-node (onderwerp-classifier)
    'add-nl-app-studio-builder-translations', // de App Studio-bouwfilm: activiteitsrijen, bouwbanner, ghost-cel, chatkolom
    'add-nl-playbooks-translations',           // Studio → Playbooks: gefaseerde AI-bouw met pauzes voor akkoord
    'add-nl-compliance-center-translations',  // Compliance Center-redesign: rail, headers, registers, kaders, ladder, checks (data-gedreven)
    'add-nl-chat-monitoring-translations',    // Chat signals: the Compliance Settings card, the notice in the chat and the embed, the three checks
    'add-nl-learning-center-translations',     // Learning Center-redesign: rail, curriculumkaart, cursustabel, Behaald, spelerchrome
    'add-nl-privacy-shield-redesign-translations', // Privacy Shield-redesign ronde 2: pijplijnstrip, categorie-matrix, de twee checks naast elkaar, What happened als kruisfilter
    'add-nl-privacy-shield-v3-translations',   // Privacy Shield ronde 3: kop met detectiestatus en PATH-strip, Overview-reviewkaart, één matrix, stroomkaart van de twee checks, What happened als één log
    'add-nl-memory-switch-translations',       // Instellingen → Geheugen: de hoofdschakelaar, de statistiekstatus en de zeven typelabels
    'add-nl-chat-activity-translations',       // Chat: de activiteitskaart boven een antwoord (de bouwers-tijdlijn in de gewone chat)
    'add-nl-app-archive-import-translations',  // App Studio "New app": the import panel for a template or app archive file, plus Export
    'add-nl-invite-redeem-translations',       // Loginscherm: de twee foutbanners van een verlopen of mislukte uitnodigingslink
    'add-nl-memory-clear-translations',        // Geheugenpaneel: "Clear All" zegt of het je persoonlijke geheugen of dat van het project wist
    'add-nl-security-key-translations',        // Security keys (YubiKey / FIDO2): the Settings → Security card and the sign-in option
    'add-nl-egress-map-translations',          // Privacy Shield "Where your data went": the rebuilt map, its tooltip, legend and controls
    'add-nl-mfa-setup-mobile-translations',    // Forced 2FA setup on a phone: what 2FA is, tap-to-add, a required_desc without "your administrator"
    'add-nl-builder-handoff5-translations',    // Automation builder, design handoff 5: header, ribbon, Settings, Runs, Versions, step drawer, agents in an AI step
    'add-nl-repeating-work-translations',      // Find repeating work: source tiles, the scan as a flow, pattern cards, feedback and undo, the launcher's tabs
    'add-nl-code-step-translations',           // Code step: parameters form, automatic checks, large editor with the AI assistant and Try it
    'add-nl-project-workspace-translations',   // Collaborative project workspace: projects list, overview, members, activity, team and AI chats, content tabs, sidebar project chat, Solution access
    'add-nl-collaboration-wave2-editor-versions-translations',     // Collaboration round 2: editing together, versions and compare, comments, since your last visit, AI that joins by itself, notebooks
    'add-nl-collaboration-wave2-documents-compliance-translations', // Collaboration round 2: documents library, pages, designed documents and presentations, compliance checks for projects
    'add-nl-agent-schedules-translations',     // Agent builder: the schedules panel (Cowork items that run as this agent, formerly scheduled agent runs)
    'add-nl-project-rail-translations',         // Project rail: switch project (with the current name), recent projects, search in this project
    'add-nl-project-collab-client-translations', // Project collaboration client: invite by name, transfer ownership, archive and restore
    'add-nl-project-tasks-translations',       // Project tasks: list and board, priority, labels, checklist, tasks from a meeting, comments; team chat threads and tagged items
    'add-nl-project-collab-translations',      // Project collaboration: bell texts for mentions, members, owner and task notifications
    'add-nl-project-golf3-translations',        // Project workspace: Undo toasts, unsaved-changes bar of the task dialog, connection status band
    'add-nl-project-golf4-translations',        // Project chat composers: accessible names of the shared composer box
    'add-nl-learning-foundations-translations', // Leerstof van de Bee Flow Basis-cursus (BFSF-474): lessen, quizzen, sims, de introtour en de actiechecklijsten
    'add-nl-notebooks-as-documents-translations', // A notebook as a document type: in the Documents library, and the notebook workspace's header and sources rail
    'add-nl-document-sharing-translations', // Sharing every document type with organisation, users and groups
    'add-nl-document-encryption-translations', // Documents: unlock-encryption prompt and the encryption error sentences
    'add-nl-spreadsheet-documents-translations', // Spreadsheets in Documents: the type in the library and gallery, the grid editor and its formula errors
    'add-nl-condition-node-translations', // Condition node: rule rows, File type, outputs and Otherwise, Suggest outputs, follow-the-route and whole-list notices, Filter a list
    'add-nl-flatten-node-translations', // Flatten a list: the step card, Simple editor sentences, Choose fields, More options, run sentences
    'add-nl-table-nodes-translations', // Read table / Edit table: the node catalog names
    'update-nl-legal-register-2026-10', // Legal register review of 6 Oct 2026: corrected framework, milestone and check Dutch (old shipped text only), new milestones, "Legal status checked" chip and Sources
    'update-nl-compliance-detect-2026-10', // Compliance round 2 detection and legal wording: one-month DSR clock, CRA notification, DORA/Data Act/EAA/PLD/Machinery terms, encryption levels (old shipped text only), two new milestones; after the legal register review, whose Dutch it partly replaces
    'update-nl-compliance-ui-2026-10', // Compliance Center UI round 2: Dutch for the strings the eleven UI packages added, and reworded Dutch where the English changed meaning (old shipped text only)
    'add-nl-hardcoded-admin-2026-10-translations', // Admin screens (subscriptions, organisation, AI configuration, monitoring, languages, SSO): Dutch for strings that used to be hard-coded English
    'add-nl-hardcoded-pages-shell-2026-10-translations', // Dutch for the user-facing text agent-hub used to hard-code in English: pages, shell, chat footer, meetings, renderers
    'add-nl-hardcoded-integrations-agents-2026-10-translations', // Hard-coded English literals converted to keys: integrations, agents, appearance, support, knowledge, setup wizards
    'add-nl-hardcoded-automation-builder-2026-10-translations', // Automation builder: Dutch for the strings that used to be hard-coded English (panels, step editors, trigger filters, pickers, output views)
    'add-nl-hardcoded-website-admin-2026-10-translations', // Website admin (Product Website builder): strings that had no key
    'add-nl-hardcoded-studio-admin-2026-10-translations', // Studio screens (App Studio, Automations, Executions, Solutions, Support): Dutch for literals that now go through t()
    'add-nl-mcp-access-2026-10-translations',     // MCP access: named MCP tokens (Settings → Security) and the organisation's MCP access policy
    'add-nl-ui-complete-2026-10-translations',    // Every UI string without Dutch (2026-10): agent studio, knowledge, skills, meetings, webpages, cowork, admin, chat, ...
    'add-nl-learn-content-2026-10-translations',  // Learning Center lesson content for every course but Foundations (2026-10)
    'add-nl-builder-fixes-2026-10',            // Builder fixes Oct 2026: HTTP query parameters and cURL import, who can call an automation as an agent tool, assistant questions/plans/tables, Studio no-access
    'add-nl-cms-blog-translations',            // Website blog: editor Blog entry, Markdown toolbar, Latest posts block, and the public /nl/blog labels
    'add-nl-cms-redirects-translations',       // Website redirect manager: the Redirects entry and its inspector
    'add-nl-cms-share-image-translations',     // Website design: card style of the generated share image
    'add-nl-automation-run-access-translations', // Automations: the hint for a viewer who may not start a run
    'add-nl-datatable-quota-translations',     // Datatables: the storage-limit refusals, each saying what to do
    'add-nl-meeting-import-translations-2026-10', // Meeting notes: the progress line and failure sentences of a background Teams / Meet import
    'add-nl-app-studio-documents-2026-10-translations', // App Studio: Studio documents in an app (document viewer, picker, compare)
    'add-nl-nc-trigger-scope-2026-10-translations', // Automations: the Nextcloud trigger switch "also react to events of colleagues"
    'add-nl-automation-testing-translations', // Automations: testing in the builder (dry run, live test, run phases, toasts, the test form and approval overlay)
    'add-nl-automation-testing-cases-translations', // Automations: the code-step test cases (Tests tab, test editor, checks, failure reasons, save as test case, line changes)
    'add-nl-handover-translations',            // Automations: the assistant column in plain words (the card after a save, the preview of a change, the vocabulary)
    'update-nl-memory-2026-10',                // Memory: Dutch for the memory manager, chat controls, org Memory admin page and Settings lines; "Conversation memory" becomes "Context in lange gesprekken" (old shipped text only)
    'add-nl-kb-query-log-translations-2026-11', // Knowledge base search log: Studio tab and enable form, Compliance Center pages, App Studio and automation steps
    'add-nl-admin-studio-2026-11-translations', // Admin dashboard in the Studio layout: rail groups, phone drawer, access sections, server licence / modules / languages / release notes copy
    'add-nl-admin-studio-2-2026-11-translations', // Admin dashboard in the Studio layout, second round: the Appearance sections and the Look editor's section list
    'add-nl-admin-studio-3a-2026-11-translations', // Admin dashboard in the Studio layout, round 3a: Integrations sections and transcription engines, SSO and Agent Designer section lists
    'add-nl-admin-studio-3b-2026-11-translations', // Admin dashboard in the Studio layout, round 3b: the AI Monitor and Website analytics chrome
    'add-nl-admin-studio-4a-2026-11-translations', // Admin dashboard in the Studio layout, round 4a: Agent Designer section bodies, Support views, Subscriptions tables
    'add-nl-web-fixes-2026-11-translations', // Web fixes: a policy text that could not be loaded, a vault entry that could not be forgotten, the read-only default language
    'add-nl-billing-status-2026-11-translations', // Subscriptions: the label of the status manual_action_required (payment failed until the dunning cap)
    'add-nl-mail-trigger-2026-11-translations', // New-email trigger: the Cowork option and its settings, the agent's mail trigger dialog
    'add-nl-ai-act-register-2026-11-translations', 'add-nl-drive-connections-2026-12-translations', // AI Act register: the Current / Removed filter and the names of removed automations and agents; then the GDPR request search's line for connected drive folders
    'add-nl-nc-link-2026-11-translations', // Linking a Nextcloud account once after a normal sign-in; a pairing code is shown once
    'add-nl-teams-setup-2026-11-translations', 'add-nl-frappe-crm-translations', // Teams meeting notes setup (guide, diagnostics, consent link, members overview, organisation-wide import); then the Frappe CRM integration card
    'add-nl-fix-english-2026-10-translations', // Corrects keys an earlier catalogue shipped as English: after every catalogue above, so its Dutch wins.
    // Settings menu clean-up: "Instellingen → Integraties" becomes "Instellingen → Koppelingen", "Organisatie-instellingen → …" the real menu path, and the relabelled rows (old shipped text only). After the memory catalogue, whose "Context in lange gesprekken" it rewords.
    'update-nl-settings-nav-2026-10', 'update-nl-admin-scope-2026-11', // then the admin scope labels (old shipped text only)
    'update-nl-nc-trigger-scope-calendar-2026-10', // The colleagues switch covers calendar events: its Dutch hint says so (old shipped text only)
    'update-nl-automation-wording-2026-11', // Automation wording round: six reworded English texts get their Dutch (old shipped text only)
    'update-nl-learn-action-limits-2026-11', // App actions lesson quiz: the corrected step, nesting and action limits (old shipped text only)
    'update-nl-admin-dashboard-2026-11', // Admin dashboard round: provider-neutral AI configuration texts, the context lesson's model example and the relabelled admin panels; data in data/admin-dashboard-2026-11/*.json (old shipped text only)
    'update-nl-learn-cowork-2026-11', 'update-nl-document-sharing-2026-11', 'update-nl-meetings-glossary-2026-11', 'update-nl-admin-clarity-2026-11', 'update-nl-glossary-2026-11', 'update-nl-settings-places-2026-11', 'update-nl-learn-shell-2026-11', 'update-nl-learn-toolbox-2026-11', 'update-nl-learn-gui-2026-12', 'update-nl-learn-dictation-2026-12', 'update-nl-learn-image-switch-2026-12', 'update-nl-learn-documents-projects-2026-12', 'update-nl-admin-places-2026-12', 'update-nl-learn-admin-places-2026-12', 'update-nl-look-tab-2026-12', 'update-nl-agents-in-studio-2026-12', 'update-nl-access-tab-name-2026-12', 'update-nl-docs-site-2026-12', 'update-nl-learn-bing-retired-2026-12', // Cowork course after the Cowork redesign, data in data/learn-cowork-2026-11-nl.json (old shipped text only; after settings-nav and admin-dashboard, whose two Cowork lesson keys moved here); then the document sharing dialog: recipients read or also edit, as the English says; then one Dutch word for meetings, "vergadering", Teams named in the empty library; then the admin clarity round: the Microsoft 365 group sync removal switch in plain words and the compliance check's encryption default; then the glossary round, data in data/glossary-2026-11-nl.json: Bee for the AI, Vergaderingen as the place, opdracht for Cowork work, Eigenaar / Bewerker / Lezer, je never u, no English left on the member screens, after every rewording above (all: old shipped text only); then copy that named a renamed settings page: Account, Memory, Help → Learn; then the Learning Center lessons for the redesigned shell (six places, the five Settings sections, Meetings as a place, approvals in Cowork and the bell), data in data/learn-shell-2026-11-nl.json, after the settings-nav, admin-dashboard and glossary catalogues whose Dutch it lists as old text (all: old shipped text only); then the three Webpages lessons after webpages moved to the Toolbox (describe to build, Ask Bee, the Share dialog, Publish changes), data in data/learn-toolbox-2026-11-nl.json (old shipped text only); then the lessons after the member interface round (Help in Settings, the + menu with Image as a switch, webpages made in Studio, Cowork's opdracht), data in data/learn-gui-2026-12-nl.json, after every learn catalogue whose Dutch it lists as old text (old shipped text only); then the dictation lesson after voice mode left the composer (dictation only, two reasons a mic is missing), data in data/learn-dictation-2026-12-nl.json, after the catalogues whose Dutch it lists as old text (old shipped text only); then eight lesson texts after the composer's Image switch change (it stays on until switched off; Websites bezoeken needs Op internet zoeken), data in data/learn-image-switch-2026-12-nl.json, after the member interface lessons it rewords (old shipped text only); then the Documents and Projects lessons as the screens are now (a project's five tabs with the Bibliotheek, Delen, Bee in dit project; files opening on the right with versions and Locaties; Word templates on the Sjablonen tab; notebooks shared or archived), data in data/learn-documents-projects-2026-12-nl.json, after every learn catalogue whose Dutch it lists as old text (old shipped text only); then copy that named admin places by their old names after the admin redesign (Beheer → <pagina>, Gebruikers en groepen is Beheer → Mensen → Groepen, no emoji in admin headings, the two lesson quotes of the no-groups sentence), after every catalogue whose Dutch it lists as old text (old shipped text only); then the Learning Center lessons that sent an administrator to the old admin dashboard (Beheer → <pagina> → <tabblad>, Toegang opens on Wie krijgt het, Plafond is Wat de organisatie mag gebruiken, a menu rij is a page or a tab), data in data/learn-admin-places-2026-12-nl.json, after the learn and admin catalogues whose Dutch it lists as old text (old shipped text only); then the Look tab's description after the old Look editor left the admin dashboard: the default theme and whether people may choose their own (old shipped text only); then the compliance fix that sent an administrator to the organisation's Agents page, which left the admin dashboard, names Studio → Agents, data in data/agents-in-studio-2026-12-nl.json, after the compliance and admin catalogues whose Dutch it lists as old text (old shipped text only); then the line above an organisation's plan on Admin → Access names the tab Wie krijgt het, which was Toekenningen (old shipped text only); then the Nextcloud setup error screen's fallback line names the connector troubleshooting page on GitHub, as docs.beeflow.ai is no longer published (old shipped text only); then the AI configuration lesson without the removed Bing search provider (the dropdown as it is, no Bing key as a backend), after the learn catalogues whose Dutch it lists as old text (old shipped text only)
    // After every catalogue file above: first the member words round (Dec 2026: one word per concept, Dutch relative times and agent empty states; old shipped text only), then stored translations follow the routine → automation keys, and shipped Dutch "routine" becomes "automatisering"; then the Swarm chat tier as Investigate (Uitzoeken): its name, picker line, model setup note and the beta blurb (old shipped text only).
    'update-nl-member-words-2026-12', 'update-nl-speaker-example-2026-12', 'rename-routine-i18n-2026-10', 'update-nl-investigate-2026-12',
    // Dutch for new namespaces (i18n/defaults/nl/<namespace>.json): no line here; its checksum covers those files.
    'add-nl-namespace-files',
];

/**
 * Migrations that deliberately do NOT run at boot. They exist, they are not
 * forgotten files, and they belong in neither of the two lists above: an
 * operator runs them by hand (`node server/migrations/<name>.js`), after the
 * dry run that their own header prescribes. The registration test
 * (boot/bootMigrations.test.js) uses this list to tell "manual" apart from
 * "lost".
 */
const MANUAL_MIGRATIONS = [
    // Herschrijft KB-brongrants over bestaande kennisbanken; wil een dry-run
    // en een blik op de uitkomst voordat hij op productiedata losgaat.
    'kb-sources-backfill',
    // Publishes KBs that hang on org agents — a visibility widening that you
    // do not want to silently repeat on every boot.
    'publish-kbs-linked-to-org-agents',
    // One-off agents.published_config backfill; stores/agent/initSchema.js: NOT at boot.
    'agents-published-config',
    'stale-free-limits-repair-2026-11', // BFSF-249: a deliberate 5/3 override looks the same, --dry-run first
];
const { LEDGER_TABLE, ensureLedgerTable } = require('../stores/lib/ddlLedgerTable');
const { checksumOf } = require('./migrationChecksum');

/** name → {checksum, applied_at} for every recorded entry; creates the table on first use. */
async function readLedger() {
    const db = require('../db');
    // One owner of the ledger table's own DDL: the store schemas record in it
    // too (stores/lib/ddlLedger.js, rows named `store:<tag>`).
    await ensureLedgerTable(typeof db.ledgerQuery === 'function' ? db.ledgerQuery : (sql) => db.exec(sql));
    const rows = await db.getAll(`SELECT name, checksum, applied_at FROM ${LEDGER_TABLE}`);
    return new Map(rows.map((r) => [r.name, r]));
}

/**
 * @param {string} checksum
 * @param {string} name
 */
async function record(name, checksum) {
    await require('../db').run(
        `INSERT INTO ${LEDGER_TABLE} (name, checksum, applied_at) VALUES ($1, $2, now())
         ON CONFLICT (name) DO UPDATE SET checksum = EXCLUDED.checksum, applied_at = now()`,
        [name, checksum]);
}

/**
 * Run a list of migrations in order and record every successful one in the
 * ledger. Every error is caught and collected — one broken catalogue must not hold
 * back the rest — but it is NOT silent: the caller receives the failures and decides
 * itself whether that is a warn (boot) or an exit 1 (migration runner).
 *
 * @returns {Promise<{ok: string[], skipped: string[], failed: {name: string, error: string}[]}>}
 * @param {string[]} names
 * @param {{ log?: Pick<Console, 'warn' | 'log'>, force?: boolean }} [opts] a Console or the telemetry logger
 */
async function runList(names, { log = require('../telemetry/log'), force = false } = {}) {
    /** @type {{ ok: string[], skipped: string[], failed: { name: string, error: string }[] }} */
    const out = { ok: [], skipped: [], failed: [] };
    let ledger = new Map();
    try {
        ledger = await readLedger();
    } catch (e) {
        // No ledger means the pre-ledger behaviour: run everything, record nothing.
        log.warn(`[BootMigrations] ledger onbereikbaar, volledige ladder draait: ${/** @type {Error} */ (e).message}`);
    }
    for (const name of names) {
        try {
            const checksum = checksumOf(name);
            const prior = ledger.get(name);
            if (prior && !force && prior.checksum === checksum) {
                out.skipped.push(name);
                continue;
            }
            if (prior && prior.checksum !== checksum) {
                log.log(`[BootMigrations] ${name} is gewijzigd sinds ${prior.applied_at} en draait opnieuw`);
            }
            await require(`../migrations/${name}`).up();
            out.ok.push(name);
            try {
                await record(name, checksum);
            } catch (e) {
                log.warn(`[BootMigrations] ${name} geslaagd maar niet geregistreerd (draait volgende keer opnieuw): ${/** @type {Error} */ (e).message}`);
            }
        } catch (e) {
            out.failed.push({ name, error: /** @type {Error} */ (e).message });
            log.warn(`[BootMigrations] ${name} faalde: ${/** @type {Error} */ (e).message}`);
        }
    }
    return out;
}

/** @param {Parameters<typeof runList>[1]} [opts] */
async function runLooseMigrations(opts) {
    return runList(LOOSE_MIGRATIONS, opts);
}

/** @param {Parameters<typeof runList>[1]} [opts] */
async function runNlTranslations(opts) {
    return runList(NL_TRANSLATIONS, opts);
}

module.exports = { LOOSE_MIGRATIONS, NL_TRANSLATIONS, MANUAL_MIGRATIONS, LEDGER_TABLE, runLooseMigrations, runNlTranslations };
