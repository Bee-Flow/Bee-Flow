/**
 * Making an older publication the live version again ("Make this the live version" in the version
 * history), and what the history shows about each publication.
 *
 *   publishedHistory   per publication: whether it is live, its verdict, when it was checked and
 *                      whether on the data model of now ("checked on <date>, different model")
 *   missingFields      the fields an old version reads that the current data model lacks
 *   republish          the rollback: refused with sentences that name those fields (a key with
 *                      values each, ./say.mts, and their English in `error`); else the
 *                      published pointer moves back in one transaction (the draft stays), the
 *                      triggers and webhooks of that version are armed, an audit row is written,
 *                      the watch starts and the smoke tests of the app run against it
 *
 * What a rollback does NOT bring back (the dialog lists it): rows written by the version it
 * replaces, mail that was sent, outgoing writes to other systems, fields added to the data model,
 * and recipe outcomes until their next refresh. The data model is never rolled back.
 */

import { createRequire } from 'node:module';
import { fieldRefsOf } from './fieldRefs.mts';
import { fieldsOf, indexTables, tableKeyOf, textOf } from './defWalk.mts';
import { fieldValue, nameBook, tableValue } from './names.mts';
import type { NameBook } from './names.mts';
import { englishOf, msg } from './say.mts';
import type { Msg } from './say.mts';
import { restorePointDays } from './restorePoints.mts';
import { fingerprintOf, releaseModel } from './fingerprint.mts';
import { recoveryGuard, recoveryRefusal } from './recovery.mts';
import type { RollbackInput } from './rollbackGate.mts';
import { buildReport, reportTests } from './report.mts';
import type { RoundResult } from './report.mts';
import type { GoLiveReportStore, PublicationSnapshot, PublishedRow } from '../../stores/studioApp/goLiveReports.mts';
import type { RecoveryReason, RepublishOptions, RepublishResult } from '../../stores/studioApp/republish.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;

export type RollbackApp = { id: string; userId: string; name?: string | null; organizationId?: string | null; isPublished?: boolean; sharedGroups?: string[] | null; publishedDefinition?: unknown; publishedVersion?: number | null };

/**
 * A field an old version reads that the model lacks; `restorePoint` when a restore point still holds
 * it: one of the field (`kind: 'field'`) or of its whole removed table (`kind: 'table'`).
 */
export type MissingField = { table: string; field: string; restorePoint?: { tableId: string; fieldId: string; until: string | null; kind?: 'field' | 'table' } };

/** `table.field` for every field of a model, by key and by id. */
function fieldSet(model: unknown): Set<string> {
    const out = new Set<string>();
    for (const t of indexTables(model).tables) {
        for (const f of fieldsOf(t)) {
            for (const ref of [textOf(f.key), textOf(f.id)]) if (ref) out.add(`${tableKeyOf(t)}.${ref}`);
        }
    }
    return out;
}

function systemColumns(): Set<string> {
    const { SYSTEM_COLUMNS } = nodeRequire('../dataModel') as { SYSTEM_COLUMNS: string[] };
    return new Set(SYSTEM_COLUMNS);
}

/**
 * The fields `def` reads or writes that the current model lacks. With the model stamped on the
 * publication, a field counts when it was there then and is gone now; a publication from before
 * the stamp is read against the current model, leaving the system columns out.
 */
export function missingFields(def: unknown, publishedModel: unknown, currentModel: unknown): MissingField[] {
    const now = fieldSet(currentModel);
    const was = publishedModel ? fieldSet(publishedModel) : null;
    const system = systemColumns();
    const seen = new Map<string, MissingField>();
    for (const ref of fieldRefsOf(def, publishedModel ?? currentModel)) {
        const key = `${ref.table}.${ref.field}`;
        if (now.has(key) || seen.has(key)) continue;
        if (was ? !was.has(key) : system.has(ref.field)) continue;
        seen.set(key, { table: ref.table, field: ref.field });
    }
    return [...seen.values()].sort((a, b) => `${a.table}.${a.field}`.localeCompare(`${b.table}.${b.field}`));
}

/** Each field quoted by the names of the model the version was read with ("“Orders › Note”"). */
const quotedFields = (list: MissingField[], book: NameBook): Msg[] => list.map((m) => msg('studio_golive.rollback_quoted', { name: fieldValue(m.table, m.field, book) }));

/** When putting a removed part back stays possible: until the first point expires, else for the days a point is kept. */
function keptMsg(held: MissingField[]): Msg {
    const until = held.map((m) => m.restorePoint?.until).filter((d): d is string => !!d).sort()[0];
    if (until) return msg('studio_golive.rollback_kept_until', { date: until.slice(0, 10) });
    const days = restorePointDays();
    return days > 0 ? msg('studio_golive.rollback_kept_days', { days }) : msg('studio_golive.rollback_kept');
}

/**
 * How the restore points put the held fields back: a field held on its own is restored under the
 * fields of its table, a field of a removed table by restoring that table under "Removed tables".
 * Both can hold for one version, each with its own sentence.
 */
function restoreMsgs(held: MissingField[], book: NameBook): Msg[] {
    const out: Msg[] = [];
    const ownPoint = held.filter((m) => m.restorePoint?.kind !== 'table');
    if (ownPoint.length) {
        out.push(msg(ownPoint.length === 1 ? 'studio_golive.rollback_held_field_one' : 'studio_golive.rollback_held_field_many', {
            fields: quotedFields(ownPoint, book), button: msg('studio_tests.removed_restore'),
        }));
    }
    const tables = [...new Set(held.filter((m) => m.restorePoint?.kind === 'table').map((m) => m.table))];
    if (tables.length) {
        out.push(msg(tables.length === 1 ? 'studio_golive.rollback_held_table_one' : 'studio_golive.rollback_held_table_many', {
            tables: tables.map((t) => msg('studio_golive.rollback_quoted', { name: tableValue(t, book) })),
            button: msg('studio_golive.removed_table_restore'), place: msg('studio_golive.removed_tables_title'),
        }));
    }
    return [...out, keptMsg(held)];
}

/**
 * The refusal as sentences, each a key with values: the fields by the names they had, and what to do.
 * A field a restore point still holds (of the field, or of its removed table) is named with how to
 * put it back from the tables panel and how long that stays possible.
 */
export function missingFieldsMsgs(missing: MissingField[], model: unknown = null): Msg[] {
    const book = nameBook(null, model);
    const one = missing.length === 1;
    const held = missing.filter((m) => m.restorePoint);
    const opening = msg(one ? 'studio_golive.rollback_missing_one' : 'studio_golive.rollback_missing_many', { fields: quotedFields(missing, book) });
    if (!held.length) return [opening, msg(one ? 'studio_golive.rollback_add_back_one' : 'studio_golive.rollback_add_back_many')];
    const rest = held.length < missing.length ? [msg('studio_golive.rollback_others_by_hand')] : [];
    return [opening, ...restoreMsgs(held, book), ...rest, msg('studio_golive.rollback_then_live')];
}

/** The refusal in English (the tools, the logs). */
export function missingFieldsSentence(missing: MissingField[], model: unknown = null): string {
    return missingFieldsMsgs(missing, model).map(englishOf).join(' ');
}

/** The refusal of a version that reads fields the model lacks: its English and its sentences. */
function mismatch(missing: MissingField[], model: unknown): RepublishAnswer {
    const msgs = missingFieldsMsgs(missing, model);
    return { ok: false, status: 409, code: 'golive.model_mismatch', error: msgs.map(englishOf).join(' '), msgs, missingFields: missing };
}

/** The ids of a missing field in the model it was read from (the publication's, else the current one). */
function idsOf(model: unknown, m: MissingField): { tableId: string; fieldId: string } | null {
    const table = indexTables(model).tables.find((t) => tableKeyOf(t) === m.table);
    const field = table ? fieldsOf(table).find((f) => textOf(f.key) === m.field || textOf(f.id) === m.field) : null;
    const tableId = table ? textOf((table as Obj).id) : null;
    const fieldId = field ? textOf(field.id) : null;
    return tableId && fieldId ? { tableId, fieldId } : null;
}

/** The refusal with the restore points that still hold its missing fields. */
async function withRestorePoints(appId: string, readModel: unknown, refused: RepublishAnswer, deps: RollbackDeps): Promise<RepublishAnswer> {
    if (refused.ok !== false || !refused.missingFields?.length || !deps.restorePoint) return refused;
    const missing: MissingField[] = [];
    for (const m of refused.missingFields) {
        const ids = idsOf(readModel, m);
        const point = ids ? await deps.restorePoint(appId, ids.tableId, ids.fieldId) : null;
        missing.push(point && ids ? { ...m, restorePoint: { ...ids, until: point.expiresAt, kind: point.kind === 'table' ? 'table' : 'field' } } : m);
    }
    return mismatch(missing, readModel);
}

/** The label of a publication's report: when it was checked, and whether on another data model. */
export function reportLabel(row: Pick<PublishedRow, 'report' | 'sameModel'>): string | null {
    if (!row.report) return null;
    const day = row.report.checkedAt ? row.report.checkedAt.slice(0, 10) : 'an unknown date';
    return row.sameModel ? `checked on ${day}` : `checked on ${day}, different model`;
}

// ── Deps ────────────────────────────────────────────────────────────────────

export type SmokeOutcome = { tests: number; verdict: RoundResult['verdict']; reportId: string | null };

export type RollbackDeps = {
    reports: () => Pick<GoLiveReportStore, 'publicationById' | 'publishedRows' | 'saveReport'> & Partial<Pick<GoLiveReportStore, 'publishedTables'>>;
    loadModel: (appId: string, ownerId: string) => Promise<unknown>;
    schemaRefusal: (def: unknown) => string | null;
    republish: (appId: string, versionId: string, ownerId: string, options?: RepublishOptions) => Promise<RepublishResult>;
    syncTriggers: (appId: string) => Promise<unknown>;
    syncWebhooks: (appId: string) => Promise<unknown>;
    audit: (entry: { app: RollbackApp; actorId: string; details: Obj }) => Promise<void>;
    /** The watch after a go-live (jobs/studioAppGoLiveWatch.mts). */
    startWatch: (app: RollbackApp, live: { version: number | null; previousVersion: number | null; previousLiveAt: string | null }) => Promise<unknown>;
    /** Runs the smoke tests of the app against `def` in the background; answers how many it starts. */
    runSmoke: (app: RollbackApp, def: Obj, model: unknown) => { tests: Promise<number>; done: Promise<SmokeOutcome | null> };
    /**
     * The access part of the check (./gate.mts rollbackAccessGate): what the version that comes back
     * gives to whom, against the live version. Null when it may go live; else the refusal to send.
     */
    accessGate?: (input: import('./rollbackGate.mts').RollbackInput) => Promise<{ status: number; body: Obj } | null>;
    /** The open restore point that holds a removed field (./restoreRemoval.mts), so the refusal can name it. */
    restorePoint?: (appId: string, tableId: string, fieldId: string) => Promise<{ expiresAt: string | null; kind?: 'fields' | 'table' } | null>;
};

/**
 * `goneTables`: for a publication checked on another data model, the names (as that model gave them)
 * of the tables it knew that the data model of now no longer has; the confirmation of "Make this
 * the live version" says them in a sentence.
 */
export type HistoryRow = PublishedRow & { label: string | null; goneTables?: string[] };

/** The publications on another model that the history reads the model of (the newest; older ones say only "different model"). */
const GONE_TABLES_ROWS = 25;

/** The tables of `was` that `now` lacks (by key or id), by the names `was` gave them. */
export function goneTables(was: unknown, now: unknown): string[] {
    const present = indexTables(now);
    return indexTables(was).tables
        .filter((t) => !present.byRef.has(tableKeyOf(t)) && !(textOf(t.id) && present.byRef.has(textOf(t.id))))
        .map((t) => textOf((t as Obj).name).trim() || tableKeyOf(t));
}

/** The publications of the app with their verdict and label, newest first. */
export async function publishedHistory(app: RollbackApp, deps: Pick<RollbackDeps, 'reports' | 'loadModel'> = defaultRollbackDeps()): Promise<HistoryRow[]> {
    const model = await deps.loadModel(app.id, app.userId);
    const store = deps.reports();
    const rows = await store.publishedRows(app.id, releaseModel(model));
    const other = rows.filter((r) => !r.sameModel).slice(0, GONE_TABLES_ROWS).map((r) => r.id);
    // Only the table names of those publications, in one query (never their whole snapshots).
    const tablesOf = other.length && store.publishedTables ? await store.publishedTables(app.id, other) : new Map<string, unknown[]>();
    return rows.map((r) => {
        const row: HistoryRow = { ...r, label: reportLabel(r) };
        const was = tablesOf.get(r.id);
        const gone = was ? goneTables({ tables: was }, model) : [];
        return gone.length ? { ...row, goneTables: gone } : row;
    });
}

export type RepublishAnswer =
    | { ok: true; publishedVersion: number | null; snapshotId: string; report: { verdict: string | null; label: string | null }; smoke: { tests: number } }
    | { ok: false; status: number; code: string; error: string; msgs?: Msg[]; missingFields?: MissingField[]; goLive?: Obj };

const NOT_FOUND: RepublishAnswer = { ok: false, status: 404, code: 'version_not_found', error: 'This publication is not in the history of the app.' };

const REFUSED: Record<'not_published' | 'unversioned', RepublishAnswer> = {
    not_published: { ok: false, status: 409, code: 'not_published', error: 'The app is not published: publish it to choose who sees it, then choose its live version.' },
    unversioned: {
        ok: false, status: 409, code: 'golive.unversioned',
        error: 'This publication is from before version numbers were kept, so it cannot be made live again. Restore it as the draft and publish that instead.',
    },
};

function refusalFor(reason: keyof typeof REFUSED | RecoveryReason) {
    return reason === 'unversioned' || reason === 'not_published' ? REFUSED[reason] : recoveryRefusal(reason);
}

function refusalOf(snap: PublicationSnapshot, model: unknown, deps: RollbackDeps): RepublishAnswer | null {
    const schema = deps.schemaRefusal(snap.definition);
    if (schema) return { ok: false, status: 409, code: 'schema_newer', error: schema };
    const missing = missingFields(snap.definition, snap.dataModel, model);
    if (missing.length) return mismatch(missing, snap.dataModel ?? model);
    return null;
}

/**
 * The access check of the version that comes back (deps.accessGate): both versions run on the data
 * model of now (it is never rolled back), so what each gives to whom is compared there.
 */
async function accessRefusal(who: { app: RollbackApp; actorId: string; acks: string[] }, snap: PublicationSnapshot, model: unknown, deps: RollbackDeps, onApproval: RollbackInput['onApproval']): Promise<RepublishAnswer | null> {
    const gated = await deps.accessGate?.({
        app: who.app, actorId: who.actorId, snapshotId: snap.id, acks: who.acks, onApproval,
        liveDef: who.app.publishedDefinition ?? null, liveModel: model, def: snap.definition ?? {}, model,
    });
    if (!gated) return null;
    const body = gated.body as { code: string; error: string; goLive?: Obj };
    return { ok: false, status: gated.status, code: body.code, error: body.error, ...(body.goLive ? { goLive: body.goLive } : {}) };
}

/**
 * The rollback: see the header. `actorId` is the owner (the route is owner-only). A version that
 * gives more people access than the live one goes live only through the access check, as a
 * publication does (`acks`, and under `block` a second person).
 */
export async function republish(input: { app: RollbackApp; versionId: string; actorId: string; acks?: string[] }, deps: RollbackDeps = defaultRollbackDeps()): Promise<RepublishAnswer> {
    const { app, versionId, actorId } = input;
    const [snap, model] = await Promise.all([deps.reports().publicationById(app.id, versionId), deps.loadModel(app.id, app.userId)]);
    if (!snap) return NOT_FOUND;
    const refused = refusalOf(snap, model, deps);
    if (refused) return withRestorePoints(app.id, snap.dataModel ?? model, refused, deps);
    const options: RepublishOptions = {};
    const gated = await accessRefusal({ app, actorId, acks: input.acks ?? [] }, snap, model, deps, (policy, decisions) => {
        options.guard = recoveryGuard(app, snap, model, policy, decisions);
    });
    if (gated) return gated;
    const out = await deps.republish(app.id, versionId, app.userId, options);
    if (!out) return NOT_FOUND;
    if (!('ok' in out)) return refusalFor(out.refused);
    await deps.syncTriggers(app.id);
    await deps.syncWebhooks(app.id);
    await deps.audit({ app, actorId, details: { fromVersion: out.before.publishedVersion, toVersion: snap.publishedVersion, snapshotId: snap.id } });
    await deps.startWatch(app, { version: snap.publishedVersion, previousVersion: out.before.publishedVersion, previousLiveAt: out.before.publishedAt });
    const row = (await deps.reports().publishedRows(app.id, releaseModel(model))).find((r) => r.id === snap.id);
    const smoke = deps.runSmoke(app, snap.definition ?? {}, model);
    return {
        ok: true, publishedVersion: snap.publishedVersion, snapshotId: snap.id,
        report: { verdict: row?.report?.verdict ?? null, label: row ? reportLabel(row) : null },
        smoke: { tests: await smoke.tests },
    };
}

// ── The smoke tests after a rollback ────────────────────────────────────────

type TestsModule = typeof import('../appTests/runTests.mts');
type SmokeDeps = { tests: () => TestsModule; runDeps: () => import('../mcpRunHost.mts').RunDeps; reports: RollbackDeps['reports']; platform: () => string; log: { warn(m: string): void } };

async function smokeIds(app: RollbackApp, deps: SmokeDeps): Promise<Array<{ id: string; revision: number }>> {
    const { testKindOf } = nodeRequire('../appTests/kinds.mts') as typeof import('../appTests/kinds.mts');
    const rows = await deps.tests().defaultStore().listTests(app.id);
    return rows.filter((t) => testKindOf(t.kind)?.isSmoke(t.spec)).map((t) => ({ id: t.id, revision: t.revision }));
}

/**
 * Runs the smoke tests of the app against the live definition `def` (not the draft), and keeps the
 * result as a report of the tier `smoke` under a fingerprint of its own, so it never stands in for
 * the check of a publication. The statuses of the tests (which describe the draft) are not touched.
 */
export function runSmokeTests(app: RollbackApp, def: Obj, model: unknown, deps: SmokeDeps = defaultSmokeDeps()): { tests: Promise<number>; done: Promise<SmokeOutcome | null> } {
    const ids = smokeIds(app, deps).catch(() => []);
    const done = ids.then(async (list) => {
        if (!list.length) return null;
        const t = deps.tests();
        const base = deps.runDeps();
        // The app as the runner reads it, with the live definition in place of the draft.
        const live = { ...base, getApp: async (id: string) => { const a = id === app.id ? await base.getApp(id) : null; return a ? { ...a, definition: def } : null; } };
        const store = t.defaultStore();
        const revisions = new Map(list.map((x) => [x.id, x.revision] as const));
        const out = await t.runTests({ appId: app.id, tier: 'full' }, app.userId, {
            ...t.defaultTestDeps(), run: live, history: undefined,
            store: () => ({ ...store, recordTestStatuses: async (_id, statuses) => statuses.length }),
        }, { revisions });
        const verdict = (typeof out.error === 'string' ? 'infra' : out.verdict) as RoundResult['verdict'];
        const round: RoundResult = { verdict, tests: reportTests(Array.isArray(out.tests) ? out.tests as Obj[] : [], revisions, new Set()), retried: false };
        const { fingerprint, parts } = fingerprintOf({ def, model, tests: list });
        const saved = await deps.reports().saveReport(app.id, {
            fingerprint: `smoke:${fingerprint}`, tier: 'smoke', verdict, createdBy: app.userId, platformVersion: deps.platform(),
            report: buildReport({ tier: 'smoke', fingerprint, parts, platformVersion: deps.platform(), round }),
        });
        return { tests: list.length, verdict: round.verdict, reportId: saved.id };
    }).catch((e: unknown) => {
        deps.log.warn(`[golive] the smoke tests after a rollback of ${app.id} did not run: ${(e as Error)?.message}`);
        return null;
    });
    return { tests: ids.then((l) => l.length), done };
}

// ── Defaults ────────────────────────────────────────────────────────────────

function reportsDefault(): GoLiveReportStore {
    return (nodeRequire('../../stores/studioApp/goLiveReports.mts') as typeof import('../../stores/studioApp/goLiveReports.mts')).goLiveReportStore();
}

function defaultSmokeDeps(): SmokeDeps {
    const { platformVersion } = nodeRequire('./fingerprint.mts') as typeof import('./fingerprint.mts');
    return {
        tests: () => nodeRequire('../appTests/runTests.mts') as TestsModule,
        runDeps: () => (nodeRequire('../mcpRunAction.mts') as typeof import('../mcpRunAction.mts')).defaultDeps(),
        reports: reportsDefault, platform: platformVersion,
        log: nodeRequire('../../telemetry/log') as { warn(m: string): void },
    };
}

let replaced: Partial<RollbackDeps> = {};

/** Replaces some collaborators of the default deps (a route test); `init()` restores the real ones. */
export function init(deps: Partial<RollbackDeps> = {}): void {
    replaced = { ...deps };
}

export function defaultRollbackDeps(): RollbackDeps {
    return {
        ...realRollbackDeps(),
        ...replaced,
    };
}

function realRollbackDeps(): RollbackDeps {
    return {
        reports: reportsDefault,
        loadModel: async (appId, ownerId) => {
            const store = nodeRequire('../../stores/studioAppDataStore') as { getDataModel(a: string, o: string): Promise<{ model?: unknown } | null> };
            return (await store.getDataModel(appId, ownerId))?.model ?? {};
        },
        schemaRefusal: (def) => {
            const { gateDefinition } = nodeRequire('../definitionGate.mts') as { gateDefinition: (d: unknown) => { refused?: string | null; errors: Array<{ message: string }> } };
            const gate = gateDefinition(def);
            return gate.refused === 'schema_newer' ? gate.errors[0]?.message ?? 'This version was saved by a newer Bee Flow.' : null;
        },
        republish: async (...args) => {
            if (!args[3]?.guard) return { refused: 'release_changed' };
            return (nodeRequire('../../stores/studioAppStore') as { republishVersion: RollbackDeps['republish'] }).republishVersion(...args);
        },
        syncTriggers: (appId) => (nodeRequire('../triggers/triggerSync.mts') as typeof import('../triggers/triggerSync.mts')).syncAppTriggers(appId),
        syncWebhooks: (appId) => (nodeRequire('../triggers/webhook/webhookEndpoints.mts') as typeof import('../triggers/webhook/webhookEndpoints.mts')).syncWebhookEndpoints(appId),
        audit: (entry) => (nodeRequire('../publicationAudit') as { auditRepublish: RollbackDeps['audit'] }).auditRepublish(entry),
        startWatch: (app, live) => (nodeRequire('./watch.mts') as typeof import('./watch.mts')).startGoLiveWatch(app.id, live),
        runSmoke: (app, def, model) => runSmokeTests(app, def, model),
        restorePoint: (appId, tableId, fieldId) => (nodeRequire('./restoreRemoval.mts') as typeof import('./restoreRemoval.mts')).pointHolding(appId, tableId, fieldId),
        accessGate: (input) => (nodeRequire('./rollbackGate.mts') as typeof import('./rollbackGate.mts')).rollbackAccessGate(input),
    };
}
