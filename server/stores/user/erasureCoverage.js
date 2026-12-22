// @typecheck strict
/**
 * What happens to every table that can name a person when that account is
 * erased. One map, read by deleteUser (it drives the generic steps) and by the
 * footprint test (it must name every user-keyed table the schema has, or the
 * table is on the exemption list next to this file with its reason).
 *
 * The four answers, chosen per table by what the rows ARE:
 *
 *   - `deleted`:    the person's own rows; they go with the account.
 *   - `detached`:   an organisation's or a project's record that merely names
 *                   the person (who created a risk, who authored a support
 *                   reply); the column is cleared, the record stays. The
 *                   column must be nullable — the footprint test checks.
 *   - `reassigned`: the same, where the column is NOT NULL: the record is
 *                   handed to the organisation's oldest remaining admin, the
 *                   way a shared datatable is (usersDelete.oldestOrgAdmin), or
 *                   for a project record to the project's owner.
 *   - `cascade`:    the rows go when their parent goes (a foreign key with
 *                   ON DELETE CASCADE, or a store's own delete that purges the
 *                   bytes outside Postgres). Named here so the test can tell
 *                   "covered through the parent" from "forgotten".
 *
 * Tables erased by the hand-written steps in usersDelete.js are listed as
 * `step` so the map is complete without moving that code.
 */

'use strict';

/**
 * @typedef {{ mode: 'deleted', column: string, detach?: string }
 *   | { mode: 'detached', column: string }
 *   | { mode: 'reassigned', column: string, org: string }
 *   | { mode: 'reassigned', column: string, via: { parent: string, key: string, owner: string } }
 *   | { mode: 'cascade', parent: string }
 *   | { mode: 'step', step: string }} Coverage
 */

/** @type {Readonly<Record<string, Coverage>>} */
const ERASURE_COVERAGE = Object.freeze({
    // ── The hand-written steps in deleteUser ─────────────────────────────
    mcp_tokens: { mode: 'step', step: 'mcp_tokens' },
    notebooks: { mode: 'step', step: 'notebooks' },
    notebook_versions: { mode: 'cascade', parent: 'notebooks' },
    notebook_conversations: { mode: 'step', step: 'notebook_conversations' },
    user_memories: { mode: 'step', step: 'user_memories' },
    pii_vault_entries: { mode: 'step', step: 'pii_vault_entries' },
    pii_vault_counters: { mode: 'step', step: 'pii_vault_counters' },
    agent_conversations: { mode: 'step', step: 'conversations' },
    direct_conversations: { mode: 'step', step: 'conversations' },
    execution_history: { mode: 'step', step: 'execution_history' },
    message_feedback: { mode: 'step', step: 'message_feedback' },
    // The person's own problem reports (their description and the conversation they attached).
    problem_reports: { mode: 'deleted', column: 'user_id' },
    ai_usage_log: { mode: 'step', step: 'ai_usage_log' },
    chat_signal_objections: { mode: 'step', step: 'chat_signal_objections' },
    kb_query_log: { mode: 'step', step: 'kb_query_log' },
    kb_query_log_ack: { mode: 'step', step: 'kb_query_log' },
    suggestion_scan_cache: { mode: 'step', step: 'suggestion traces' },
    automation_suggestion_feedback: { mode: 'step', step: 'suggestion traces' },
    automation_credentials: { mode: 'step', step: 'automation_credentials' },
    integration_response_cache: { mode: 'step', step: 'integration cache' },
    connection_grants: { mode: 'step', step: 'connection_grants' },
    integration_connections: { mode: 'step', step: 'integration_connections' },
    voiceprints: { mode: 'step', step: 'voiceprints' },
    projects: { mode: 'step', step: 'owned projects' },
    project_shares: { mode: 'step', step: 'project_shares' },
    project_chat_messages: { mode: 'step', step: 'project team chat messages' },
    project_comments: { mode: 'step', step: 'project comments' },
    collab_doc_updates: { mode: 'step', step: 'project co-editing log' },
    project_hint_dismissals: { mode: 'step', step: 'project compliance hint dismissals' },
    agents: { mode: 'step', step: 'agents' },
    datatables: { mode: 'step', step: 'datatables' },
    notifications: { mode: 'step', step: 'notifications' },

    // ── The person's own rows ────────────────────────────────────────────
    conversation_labels: { mode: 'deleted', column: 'user_id' },
    agent_favorites: { mode: 'deleted', column: 'user_id' },
    kb_favorites: { mode: 'deleted', column: 'user_id' },
    meeting_prefs: { mode: 'deleted', column: 'user_id' },
    gmeet_import_jobs: { mode: 'deleted', column: 'user_id' },
    teams_import_jobs: { mode: 'deleted', column: 'user_id' },
    reminders: { mode: 'deleted', column: 'user_id' },
    playbooks: { mode: 'deleted', column: 'user_id' },
    ai_tasks: { mode: 'deleted', column: 'user_id' },
    ai_task_termination_log: { mode: 'deleted', column: 'user_id' },
    cowork_schedules: { mode: 'deleted', column: 'user_id' },
    cowork_runs: { mode: 'cascade', parent: 'cowork_schedules' },
    cowork_plan_jobs: { mode: 'cascade', parent: 'cowork_schedules' },
    cowork_daily_mail: { mode: 'deleted', column: 'user_id' },
    // The member's image assets (pointers to their own stored images): gone with the account.
    image_assets: { mode: 'deleted', column: 'user_id' },
    cowork_habit_signals: { mode: 'deleted', column: 'user_id' },
    cowork_habit_offers: { mode: 'deleted', column: 'user_id' },
    // A replay of a plan and its per-run verdicts (counts and step ids): the owner's, gone with the account.
    cowork_replays: { mode: 'deleted', column: 'user_id' },
    cowork_replay_events: { mode: 'cascade', parent: 'cowork_replays' },
    // A goal and what its check measured go with the item they are about.
    cowork_goals: { mode: 'deleted', column: 'user_id' },
    cowork_goal_results: { mode: 'cascade', parent: 'cowork_schedules' },
    // What Cowork proposed to change in a plan (a definition of the owner's plan): the owner's, gone with the account.
    cowork_proposals: { mode: 'deleted', column: 'user_id' },
    cowork_proposal_attempts: { mode: 'cascade', parent: 'cowork_schedules' },
    // A colleague's place on someone else's cowork goes with their account; the cowork stays its owner's.
    cowork_shares: { mode: 'deleted', column: 'user_id' },
    // A desk is the organisation's: it stays, handed to its oldest remaining admin. A role a person held goes with
    // them (the desk owner names a new holder); where they only stood in, the role stays without a stand-in. The
    // coworks on a desk (cowork_desk_members) go with their owner's items, by the foreign key to cowork_schedules.
    // The hand-offs a leading item's owner allowed (cowork_desk_follows) go with either item the same way.
    cowork_desk_follows: { mode: 'cascade', parent: 'cowork_schedules' },
    cowork_desks: { mode: 'reassigned', column: 'owner_id', org: 'organization_id' },
    cowork_desk_roles: { mode: 'deleted', column: 'holder_id', detach: 'stand_in_id' },
    // A template belongs to the organisation it was saved in: it stays, without the name of who saved it.
    cowork_templates: { mode: 'detached', column: 'created_by' },
    studio_documents: { mode: 'deleted', column: 'user_id' },
    studio_document_versions: { mode: 'cascade', parent: 'studio_documents' },
    studio_document_pictures: { mode: 'cascade', parent: 'studio_documents' },
    // A library file and its versions (document/libraryFiles.mts): they go with the document; their bytes sit under
    // the owner's prefix, which the account erasure deletes. A version names who made it: cleared for that person.
    studio_document_files: { mode: 'cascade', parent: 'studio_documents' },
    studio_document_file_versions: { mode: 'detached', column: 'created_by' },
    studio_document_folders: { mode: 'deleted', column: 'user_id' },
    document_suggestions: { mode: 'deleted', column: 'author_user_id' },
    word_templates: { mode: 'deleted', column: 'user_id' },
    icon_packs: { mode: 'deleted', column: 'user_id' },
    // Personal templates go; an organisation template the person wrote stays and loses its author.
    summary_templates: { mode: 'deleted', column: 'user_id', detach: 'created_by' },
    user_security_keys: { mode: 'deleted', column: 'user_id' },
    sso_identities: { mode: 'deleted', column: 'user_id' },
    user_notification_prefs: { mode: 'deleted', column: 'user_id' },
    consent_acceptances: { mode: 'deleted', column: 'user_id' },
    consumer_subscriptions: { mode: 'deleted', column: 'user_id' },
    azure_sync_memberships: { mode: 'deleted', column: 'user_id' },
    // The person's additional organisation roles go with them (the foreign key says the same); a role someone else
    // received from them stays, without naming who assigned it.
    org_role_assignments: { mode: 'deleted', column: 'user_id', detach: 'created_by' },
    azure_service_usage_log: { mode: 'deleted', column: 'user_id' },
    integration_activity_log: { mode: 'deleted', column: 'user_id' },
    skill_activations: { mode: 'deleted', column: 'user_id' },
    workflows: { mode: 'deleted', column: 'owner_id' },
    folders: { mode: 'deleted', column: 'owner_id' },
    project_chat_reads: { mode: 'deleted', column: 'user_id' },
    project_item_reads: { mode: 'deleted', column: 'user_id' },
    project_member_colors: { mode: 'deleted', column: 'user_id' },
    project_sidebar_pins: { mode: 'deleted', column: 'user_id' },
    // The folders the person connected from their own drive: references only, no file content.
    drive_connections: { mode: 'deleted', column: 'user_id' },
    project_member_state: { mode: 'deleted', column: 'user_id' },
    project_notification_mutes: { mode: 'deleted', column: 'user_id' },
    project_ai_feedback: { mode: 'deleted', column: 'user_id' },
    project_ai_watch: { mode: 'deleted', column: 'author_user_id' },
    collab_doc_clients: { mode: 'deleted', column: 'user_id' },
    // Automations the person made go whole (every child table cascades on the
    // automations FK); what they did on a colleague's automation goes by row.
    automations: { mode: 'deleted', column: 'user_id' },
    automation_runs: { mode: 'deleted', column: 'user_id' },
    automation_approvals: { mode: 'deleted', column: 'owner_id' },
    automation_approval_deliveries: { mode: 'deleted', column: 'user_id' },
    automation_caller_notices: { mode: 'deleted', column: 'user_id' },
    automation_event_subscriptions: { mode: 'deleted', column: 'user_id' },
    automation_evolutions: { mode: 'deleted', column: 'user_id' },
    automation_alert_rules: { mode: 'deleted', column: 'user_id' },
    // Revoke the leaver's routes and temporary test URLs even after a handover.
    automation_incident_routes: { mode: 'deleted', column: 'user_id' },
    automation_webhook_tests: { mode: 'deleted', column: 'created_by' },
    automation_usage: { mode: 'deleted', column: 'owner_user_id' },
    automation_notification_events: { mode: 'deleted', column: 'recipient_user_id' },
    automation_schedules: { mode: 'cascade', parent: 'automations' },
    webpage_public_shares: { mode: 'deleted', column: 'created_by' },
    studio_app_members: { mode: 'deleted', column: 'user_id' },
    studio_app_attachments: { mode: 'deleted', column: 'owner_user_id' },
    studio_app_retention_blobs: { mode: 'deleted', column: 'owner_user_id' },
    studio_app_connector_sync: { mode: 'deleted', column: 'owner_user_id' },
    studio_app_mail_file_imports: { mode: 'deleted', column: 'owner_user_id' },
    studio_app_data_meta: { mode: 'deleted', column: 'owner_user_id' },
    studio_app_datasets: { mode: 'deleted', column: 'owner_user_id' },
    studio_app_dataset_files: { mode: 'deleted', column: 'owner_id' },

    // The config table: the records that name a person are erased by named steps (usersDeleteSteps.js
    // eraseConfigKeys and eraseSessionsAndTokens): per-user settings, the Learning Center, MCP
    // credentials, CMS upload tickets, and the person's id in the opt-out records of the reports
    // App Studio apps mail (`studio_report_delivery_optout:<appId>`, stores/studioReportState.mts).
    config: { mode: 'step', step: 'config keys' },

    // ── Through the store that also owns the bytes outside Postgres ──────
    transcriptions: { mode: 'step', step: 'transcriptions' },
    webpages: { mode: 'step', step: 'webpages' },
    webpage_versions: { mode: 'cascade', parent: 'webpages' },
    studio_apps: { mode: 'step', step: 'studio apps' },
    studio_app_public_pages: { mode: 'cascade', parent: 'studio_apps' },
    skills: { mode: 'step', step: 'skills' },
    conversation_messages: { mode: 'step', step: 'conversations' },
    // Personal bases (no organisation) with their chunks; an organisation's stay.
    knowledge_bases: { mode: 'step', step: 'knowledge_bases' },
    kb_chunks: { mode: 'cascade', parent: 'knowledge_bases' },
    kb_document_versions: { mode: 'cascade', parent: 'knowledge_bases' },
    // The thread stays with the support desk; requester id and contact details are cleared.
    support_threads: { mode: 'step', step: 'support_threads' },

    // ── Records of the organisation or a project that name the person ───
    guardrail_events: { mode: 'detached', column: 'user_id' },
    license_keys: { mode: 'detached', column: 'user_id' },
    agent_versions: { mode: 'detached', column: 'created_by' },
    documents: { mode: 'detached', column: 'created_by' },
    kb_sources: { mode: 'detached', column: 'created_by' },
    collab_docs: { mode: 'detached', column: 'created_by' },
    support_messages: { mode: 'detached', column: 'author_user_id' },
    support_canned_responses: { mode: 'detached', column: 'created_by' },
    org_house_styles: { mode: 'detached', column: 'created_by' },
    // A custom role is the organisation's: it stays, without the name of who made it.
    org_custom_roles: { mode: 'detached', column: 'created_by' },
    dsr_requests: { mode: 'detached', column: 'created_by' },
    compliance_custom_frameworks: { mode: 'detached', column: 'created_by' },
    compliance_incidents: { mode: 'detached', column: 'created_by' },
    isms_documents: { mode: 'detached', column: 'owner_user_id' },
    iso_audits: { mode: 'detached', column: 'created_by' },
    iso_management_reviews: { mode: 'detached', column: 'created_by' },
    iso_nonconformities: { mode: 'detached', column: 'created_by,owner_user_id' },
    iso_objectives: { mode: 'detached', column: 'created_by,owner_user_id' },
    iso_obligations: { mode: 'detached', column: 'created_by,owner_user_id' },
    iso_risks: { mode: 'detached', column: 'created_by,owner_user_id' },
    iso_risk_treatments: { mode: 'detached', column: 'owner_user_id' },
    iso_soa_entries: { mode: 'detached', column: 'owner_user_id' },
    automation_agent_bindings: { mode: 'detached', column: 'created_by' },
    studio_app_email_log: { mode: 'detached', column: 'viewer_user_id' },
    // An action run: the owner's rows go with the owner (their apps cascade them too); another
    // person's run of the owner's app keeps its row with the viewer detached (payloads are nulled after 24 h).
    studio_app_action_runs: { mode: 'deleted', column: 'owner_user_id', detach: 'viewer_user_id' },
    // An armed trigger of the owner's published app: it goes with the owner (and with the app).
    studio_app_triggers: { mode: 'deleted', column: 'owner_user_id' },
    // The outbox of record triggers: rows of the owner's app, gone with the app; it names no account.
    studio_app_record_events: { mode: 'cascade', parent: 'studio_apps' },
    // A saved action test names who wrote it (an editor of someone else's app); the app keeps the test.
    studio_app_action_tests: { mode: 'detached', column: 'created_by,updated_by' },
    // A test of an app, of any kind, and who confirmed its intent; the app keeps the test.
    studio_app_tests: { mode: 'detached', column: 'created_by,updated_by,confirmed_by' },
    // One row per save of a test: the app keeps its history without naming who saved it.
    studio_app_test_revisions: { mode: 'detached', column: 'created_by' },
    // The test data of an app names who wrote it last; the app keeps its test data.
    studio_app_test_fixtures: { mode: 'detached', column: 'created_by' },
    // The baseline of a screen test names who approved or proposed it; the app keeps the baseline. It also goes with its test.
    studio_app_test_baselines: { mode: 'detached', column: 'approved_by,proposed_by' },
    // The state of an app's test twin names nobody; it goes with the app (and with the twin).
    studio_app_twins: { mode: 'cascade', parent: 'studio_apps' },
    // A check before publication names who ran it; the app keeps its reports.
    studio_app_golive_reports: { mode: 'detached', column: 'created_by' },
    // The reason a name was dropped at a publication names who gave it; the app keeps the reason.
    studio_app_removed_names: { mode: 'detached', column: 'created_by' },
    // A publication waiting for its check is the request of who asked (and the reasons they typed): it goes
    // with the account, so nothing is published on behalf of an erased person.
    studio_app_golive_waiting: { mode: 'deleted', column: 'created_by' },
    // The code of an app: a build names who started it; the app keeps the build.
    studio_app_code_builds: { mode: 'detached', column: 'created_by' },
    // A file names who last wrote it in updated_by, a column the footprint discovery does not count as
    // user-keyed (scripts/lib/userDataFootprint.js), so the generic detach cannot list the table: a step
    // of its own clears it (contentErasure.detachCodeFileAuthors) and the app keeps the file.
    studio_app_code_files: { mode: 'step', step: 'studio_app_code_files' },
    // Bytes and tree snapshots name nobody; they go with their app.
    studio_app_code_blobs: { mode: 'cascade', parent: 'studio_apps' },
    studio_app_code_trees: { mode: 'cascade', parent: 'studio_apps' },
    // The code libraries of an organisation: who made and who last changed one, and who published a release;
    // the organisation keeps the library and its releases.
    studio_org_libraries: { mode: 'detached', column: 'created_by,updated_by' },
    studio_org_library_releases: { mode: 'detached', column: 'created_by' },
    // The app-builder role: the person's place on someone else's app goes with the account; who added a builder is
    // cleared, the builder stays.
    studio_app_builders: { mode: 'deleted', column: 'user_id', detach: 'added_by' },
    // A builder's own conversation with the AI builder on someone else's app goes with the account.
    studio_app_builder_sessions: { mode: 'deleted', column: 'user_id' },
    // The revision of a screen or data model object names who made it; the app keeps the revision.
    studio_app_part_revisions: { mode: 'detached', column: 'created_by' },
    // A change waiting for the owner names who proposed and who decided it; the app keeps the change.
    studio_app_pending_changes: { mode: 'detached', column: 'created_by,decided_by' },
    // One row per save of an app's data model: the app keeps its history without naming who saved it.
    studio_app_data_model_versions: { mode: 'detached', column: 'created_by' },
    // The watch after a version went live: codes and counts of the app, gone with the app; it names no account.
    studio_app_golive_watch: { mode: 'cascade', parent: 'studio_apps' },
    // A restore point of the data model names who made the save that removed the field; the app keeps
    // the point (its values live in the app's own schema and go with the app or an erased source key).
    studio_app_restore_points: { mode: 'detached', column: 'created_by' },
    // The change route of a field names who started it; the app keeps the route.
    studio_app_field_changes: { mode: 'detached', column: 'created_by' },
    // The warehouse: who confirmed a source is cleared (its loads then wait for the app's owner to
    // confirm it again); a person's leave for the AI to read person values goes with them; the
    // organisation's acceptance of the declaration stays, handed to its oldest remaining admin.
    studio_app_wh_sources: { mode: 'detached', column: 'confirmed_owner' },
    studio_app_wh_ai_values: { mode: 'deleted', column: 'enabled_by' },
    studio_org_wh_consent: { mode: 'reassigned', column: 'accepted_by', org: 'org_id' },
    automation_form_scenarios: { mode: 'detached', column: 'created_by' },
    automation_golden_runs: { mode: 'detached', column: 'created_by' },
    automation_shares: { mode: 'detached', column: 'created_by' },
    automation_test_cases: { mode: 'detached', column: 'created_by' },
    // The import report of an automation goes with its automation (FK cascade); on an automation
    // that changed hands it stays, so its activation gate still holds, without naming the importer.
    automation_imports: { mode: 'detached', column: 'user_id' },

    // NOT NULL author columns on organisation records: to the oldest remaining org admin.
    apps: { mode: 'reassigned', column: 'created_by', org: 'organization_id' },
    automation_templates: { mode: 'reassigned', column: 'created_by', org: 'organization_id' },
    studio_app_templates: { mode: 'reassigned', column: 'created_by', org: 'organization_id' },
    project_blueprints: { mode: 'reassigned', column: 'created_by', org: 'organization_id' },
    solution_stages: { mode: 'reassigned', column: 'created_by', org: 'organization_id' },
    support_inboxes: { mode: 'reassigned', column: 'created_by', org: 'organization_id' },
    org_custom_integrations: { mode: 'reassigned', column: 'created_by', org: 'org_id' },
    // (after its parent above, so a version takes the parent's new author)
    org_custom_integration_versions: { mode: 'reassigned', column: 'created_by', via: { parent: 'org_custom_integrations', key: 'integration_id', owner: 'created_by' } },
    // NOT NULL author columns on project records: to the project's owner.
    project_chats: { mode: 'reassigned', column: 'created_by', via: { parent: 'projects', key: 'project_id', owner: 'owner_id' } },
    project_comment_threads: { mode: 'reassigned', column: 'created_by', via: { parent: 'projects', key: 'project_id', owner: 'owner_id' } },
    project_sprints: { mode: 'reassigned', column: 'created_by', via: { parent: 'projects', key: 'project_id', owner: 'owner_id' } },
    project_tasks: { mode: 'reassigned', column: 'created_by', via: { parent: 'projects', key: 'project_id', owner: 'owner_id' } },
    // A version the person saved of a colleague's app: to that app's owner.
    studio_app_versions: { mode: 'reassigned', column: 'user_id', via: { parent: 'studio_apps', key: 'app_id', owner: 'user_id' } },
});

/**
 * The entries of one mode, as `[table, entry]` pairs in map order.
 * @template {Coverage['mode']} M
 * @param {M} mode
 * @returns {Array<[string, Extract<Coverage, { mode: M }>]>}
 */
function entriesOf(mode) {
    return /** @type {Array<[string, Extract<Coverage, { mode: M }>]>} */ (
        Object.entries(ERASURE_COVERAGE).filter(([, c]) => c.mode === mode));
}

module.exports = { ERASURE_COVERAGE, entriesOf };
