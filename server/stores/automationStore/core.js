// @typecheck strict
/**
 * Shared store core (§WS5): DB handles + the self-applied migration runner.
 * Leaf module — aggregates require this; it requires nothing in automationStore/.
 */

const { run, getOne, getAll, exec, getClient, withTransaction, pool } = require('../../db');
const { makeStoreInit } = require('../lib/storeInit');
const log = require('../../telemetry/log');

// Incremental migrations owned by other stores (users, datatables) may
// arrive later. Our own delivery, privacy and run-recording guarantees
// require these objects before a caller can use this store.
const APPROVAL_DELIVERIES = 'approvals-deliveries-2026-08';
const DELIVERY_MIGRATIONS = [
    'automation-queue-recovery-2026-12',
    'automation-form-delivery-2026-12',
    'automation-webhook-run-2026-12',
    'automation-webhook-tests-2026-12',
    'automation-run-step-skip-2026-12',
    'automation-event-deliveries-2026-12',
    'automation-incidents-2026-12',
    'automation-waits-2026-12',
];
const REQUIRED = new Set([APPROVAL_DELIVERIES, ...DELIVERY_MIGRATIONS]);
const TABLE_UPGRADES = [
    // `managed_kind` — a table whose columns the platform owns (the visible
    // tier of the http_request response cache). Additive, nullable, no
    // backfill: NULL is what every existing table already is.
    'datatable-managed-kind-2026-09',
    // `source` + `sync_state` — a table whose ROWS come from elsewhere (a
    // Nextcloud Tables mirror). Additive, nullable, no backfill: NULL is what
    // every existing table already is.
    'datatable-nextcloud-source-2026-09',
    // The second source kind (a worksheet of a spreadsheet file): the
    // file-event fan-out index and one due-list index over both kinds.
    // Indexes only — the columns above already hold it.
    'datatable-spreadsheet-source-2026-09',
    'datatable-form-answers-2026-09',
];
const MIGRATIONS = [
    'automation-builder-2026-05-init',          // foundational — must succeed
    'automation-locking-and-session-2026-05',
    'automation-clear-first-run-confirm-2026-05',
    'automation-timeout-and-subs-2026-05',
    'automation-event-mode-2026-05',
    'automation-approval-and-parallel-2026-06',
    'automation-error-class-2026-06',
    'automation-approval-expiry-2026-06',
    'automation-heartbeat-2026-06',
    'automation-alerts-2026-06',
    'automation-extras-2026-06',
    'n8n-connections-2026-06',
    'automation-layers-2026-06',
    'automation-inline-layers-2026-06',
    'automation-version-summary-2026-06',
    'automation-steps-2026-06',
    'automation-runs-history-2026-06',
    'automation-fk-cascade-2026-06',            // §WS3.2 — child-table FK/CASCADE
    'automation-shared-groups-jsonb-2026-06',   // §WS3.6 — shared_groups TEXT→JSONB
    'automation-multi-trigger-2026-07',         // trigger_step_id on webhooks/subscriptions
    // Studio Projects membership. This file existed since 2026-07 but was never
    // listed here, so the column was never created and nothing could read it —
    // the projects↔automations integration was written and then abandoned
    // half-way. Registering it is what makes the column real.
    'automation-project-id-2026-07',
    'automation-pii-summary-2026-08',           // pii_summary JSONB on run steps (canvas PII colours)
    'automation-run-token-vault-2026-08',       // pii_token_map JSONB on runs (run-scoped token vault)
    'automation-form-trigger-2026-08',          // automation_form_pages + automation_form_uploads
    'automation-form-sessions-2026-08',         // automation_form_sessions (multi-page forms)
    'automation-run-root-2026-08',              // root_run_id (one history row per paused-and-resumed journey)
    'automation-generated-files-2026-08',       // automation_generated_files (PDF/Word a run produced)
    'automation-run-tables-2026-10',            // automation_run_tables (tables a run produced; own ledger, never a generated file)
    'automation-folders-2026-08',               // automation_folders + automations.folder_id (sidebar grouping)
    'automation-approvals-2026-08',             // automation_approvals (durable decision records) + audit-log repurpose
    'approvals-v2-2026-09',                     // source-agnostic approvals: app source, on_decided hook, reminder/escalation clocks
    'approvals-panel-2026-09',                  // multi-approver panels: seats, decision rules, votes table, final sign-off stage
    'approvals-stages-2026-08',                 // sequential approval stages (up to 5, named + described) + participant index
    APPROVAL_DELIVERIES,                       // automation_approval_deliveries: (channel, external id) → approvalId, so a Nextcloud reaction is routable
    'approvals-project-id-2026-09',             // project_id/project_title on approvals (Solution membership; INSERT-only, never detached)
    // Stamp every automation with its owner's organisation. The column existed
    // and was never written, so the runner derived it per run instead; a
    // shared datatable needs it to be a stored fact. Freezes today's
    // behaviour rather than changing it — see the migration's header.
    'automation-org-backfill-2026-09',
    // Rename every per-tenant datatable schema to the fixed-length hashed name.
    // MUST come before datatable-field-ids-2026-09: that one runs real DDL
    // through the engine, and it should land in the schema this leaves behind
    // rather than through the legacy-name fallback.
    'datatable-schema-rename-2026-09',
    // Address a datatable by (scope_kind, scope_id) instead of by organisation,
    // so an account with no organisation can own a PERSONAL table.
    // MUST come before datatable-field-ids-2026-09: that one reaches the rows
    // through the engine, and the engine now addresses a tenant by its scope
    // key — which does not exist until the columns below do.
    'datatable-scope-2026-09',
    // Datatable columns were stored without the `fld_*` id the migration
    // planner matches on, so no author column was ever created in Postgres.
    // Backfills the ids and builds the columns that were skipped. Self-limiting:
    // once every field has an id it finds nothing and does no DDL.
    'datatable-field-ids-2026-09',
    ...TABLE_UPGRADES,
    'automation-form-audience-2026-09',         // automation_form_pages.audience / shared_groups / shared_user_ids
    // Multi-trigger automations, second slice: `automation_runs.root_step_id`
    // (which trigger a run entered through — what lets an approval under a
    // secondary trigger resume on the right root) and `automation_schedules`
    // (additional schedule triggers; the primary stays on the automations row).
    'automation-multi-trigger-2026-09',
    // automation_evolutions: an automation's proposals to change its own definition,
    // applied after approval as a new version, watched by a canary, rolled back
    // on regression. See automation/evolution.js.
    'automation-evolution-2026-09',
    // The trigger sample vault's table never had a writer or a
    // reader. automation-extras-2026-06 above no longer creates it; this drops
    // it on installs that still carry it, and is a probe-only no-op after that.
    'drop-automation-trigger-samples-2026-09',
    // The full copy of a step output the run history truncated, so a
    // run that resumes after a form page or an approval gets it back.
    'automation-run-full-outputs-2026-09',
    // Studio → Automations handoff 5: the live/working split (+ one-time
    // backfill), the trash, version milestones, run outcome/test/caller
    // columns, structured step errors, shares, notification events and org
    // templates. One migration for every package of that work.
    'automation-handoff5-2026-09',
    // Solution stages: a PRD deployment asks through this table with
    // source='deployment' and the sentinel step_id 'stage.prd', so
    // approvals_source_shape is untouched. Adds `deployment_id` + a partial
    // index; IF NOT EXISTS only.
    'approvals-deployment-source-2026-10',
    // input_json / output_json from JSONB to JSON: JSONB sorts an object's
    // keys, so a replayed or resumed run rebuilt runState with the author's
    // key order lost. Probe-only once converted.
    'automation-run-step-json-order-2026-10',
    // binding_warnings JSONB on run steps: the mappings that found nothing
    // while the step ran (the runner's binding log). Additive, no backfill.
    'automation-run-step-binding-warnings-2026-10',
    // verdict JSONB on run steps: an AI step's own verdict on its work, when
    // Cowork asked for one (core/automationRunner/aiStepVerdict.mts). Additive.
    'automation-run-step-verdict-2026-11',
    // automation_agent_bindings: which agents may call an agent_call automation.
    // A table, not a definition field, so no copy of an automation carries a grant.
    'automation-agent-bindings-2026-10',
    // pending_work / pending_lease_until / pending_attempts on
    // automation_form_sessions: an accepted form submission is persisted
    // before its 202, so a deploy or crash no longer drops it
    // (automation/formQueue.js). Additive, no backfill.
    'automation-form-session-pending-2026-10',
    // runs that use the caller's own connections (runPolicy.connections =
    // 'caller'): the run's fixed mode, the identity a step ran as, and the
    // one-time notice a caller has seen. Additive.
    'automation-caller-connections-2026-10',
    // parent_id on automation_folders: folders nest; names unique per parent.
    'automation-folder-parent-2026-10',
    // The run profile (automation_runs.run_profile) and every column of the
    // build-and-test journey: sandbox approvals, test-link form pages and their
    // sessions. Additive, nullable or defaulted, no backfill.
    'automation-run-profile-2026-11',
    // An event subscription may belong to a Cowork item (an agent that starts on
    // a new mail): automation_id nullable, cowork_schedule_id + exactly-one-owner
    // CHECK. Applies the cowork DDL first (the FK needs the table).
    'agent-mail-trigger-2026-11',
    // automation_webhooks.secret holds the signing secret sealed. Seals, in
    // place, every value that is not sealed yet; finds nothing after that.
    'automation-webhook-secret-sealed-2026-11',
    // prev_secret / prev_valid_until on automation_webhooks: the secret from
    // before a rotation still verifies for the overlap. Additive, nullable.
    'automation-webhook-rotation-2026-11',
    // automation_webhook_deliveries: what arrived at a webhook address (status,
    // size, a hash, time; never a body). Starts empty.
    'automation-webhook-deliveries-2026-11',
    // auth_mode on automation_webhooks: 'hmac' (signed, the default) or
    // 'header_token' (a fixed token in a header; secret holds its sealed
    // sha256). Additive, defaulted.
    'automation-webhook-auth-mode-2026-11',
    // automation_imports: the migration report of a draft imported from
    // another workflow tool (Windmill), with the dry-run mark and the
    // acknowledged checklist items the activation gate reads. Starts empty.
    'automation-imports-2026-11',
    // cowork_schedule_id: the Cowork item an automation belongs to (its plan, a
    // goal's check). Such an automation stays out of the person's lists and goes
    // with its item (FK ON DELETE CASCADE). Applies the cowork DDL first.
    'automation-cowork-owned-2026-12',
    'automation-run-queue-2026-12',
    ...DELIVERY_MIGRATIONS,
];

const initDB = makeStoreInit('AutomationStore', _initDB);

async function _initDB() {
    // The init migration creates the base tables — if it fails there is no
    // schema at all, so rethrow and do NOT mark initialized (the next call
    // retries rather than serving a store with no tables).
    await require(`../../migrations/${MIGRATIONS[0]}`).up();

    /** @type {string[]} */
    const failures = [];
    let freshTables = false;
    for (const name of MIGRATIONS.slice(1)) {
        try {
            // DatatableStore is scheduled after this store. On a clean
            // install it creates all four sets of columns and indexes.
            // Existing tables still need the early upgrade here.
            if (name === TABLE_UPGRADES[0]) {
                const tables = await getOne("SELECT to_regclass('datatables') IS NULL AS missing");
                freshTables = tables?.missing === true;
            }
            if (freshTables && TABLE_UPGRADES.includes(name)) continue;
            await require(`../../migrations/${name}`).up();
        } catch (e) {
            failures.push(name);
            log.error(`[AutomationStore] migration ${name} FAILED: ${/** @type {Error} */ (e).message}`);
        }
    }
    // The store memo resets on rejection. The next caller retries the
    // same idempotent ladder, including after a transient DDL lock timeout.
    const blocked = failures.filter(name => REQUIRED.has(name));
    if (blocked.length) throw new Error(`Required automation migrations failed: ${blocked.join(', ')}`);
    if (failures.length) {
        log.error(`[AutomationStore] ${failures.length} migration(s) failed to apply: ${failures.join(', ')} — the automation schema may be incomplete and queries referencing the missing columns will error. Fix the migration / ensure the DB is reachable and restart.`);
    } else {
        log.info('[AutomationStore] PostgreSQL initialized');
    }
}

// MIGRATIONS is exported for the registration tests (read, never mutated).
module.exports = { run, getOne, getAll, exec, getClient, withTransaction, pool, initDB, MIGRATIONS: Object.freeze([...MIGRATIONS]) };
