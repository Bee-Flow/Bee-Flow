/**
 * stores/studioApp/goLiveReports.mts: what the check before publication keeps.
 *
 *   studio_app_golive_reports   one row per check of an app: the fingerprint it holds for, the tier
 *                               (fast, full, baseline), the verdict, and the report itself (codes,
 *                               counts and every test with its revision; never a row value).
 *                               Rows older than STUDIO_APP_GOLIVE_REPORT_DAYS (resolved by the
 *                               caller, 0 = keep every one) go in the statement that adds one.
 *   studio_app_removed_names    a table, field, role, screen, action, public address or webhook
 *                               that existed at a publication and was dropped, with the reason
 *                               the person gave. One row per name; a later reason replaces it.
 *                               A reason Bee Flow gives itself also keeps its key and values
 *                               (`reason_msg`), so it reads in the reader's language; `reason`
 *                               keeps its English, and is all an older row has.
 *   studio_apps.golive_*        the app's own policy (only ever stricter than the organisation's),
 *                               when its baseline was recorded, and whether it existed before
 *                               this check shipped (those apps record a baseline once, without
 *                               asking anything).
 *   studio_app_versions.*       the data model, the published version and the report of a
 *                               publication, next to the definition it froze (stampPublication,
 *                               right after the publication is written).
 *
 * Every query is keyed by the app id the caller has ALREADY authorised. Plain TypeScript that
 * takes its database as `db` and its init as `ready`; goLiveReportStore() wires the server's own.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export interface Queryable {
    query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

export { GOLIVE_DDL, GOLIVE_COLUMNS } from './goLiveSchema.mts';

export type GoLiveVerdict = 'passed' | 'failed' | 'error' | 'infra' | 'not_run';
export const GOLIVE_VERDICTS: readonly GoLiveVerdict[] = Object.freeze(['passed', 'failed', 'error', 'infra', 'not_run']);
/** `smoke`: the smoke tests after a version was made live again, under a fingerprint of its own (`smoke:…`). */
export type GoLiveTier = 'fast' | 'full' | 'baseline' | 'static' | 'smoke';

export type GoLiveReportRow = {
    id: string; appId: string; fingerprint: string; tier: GoLiveTier; verdict: GoLiveVerdict;
    report: Record<string, unknown>; platformVersion: string | null; createdBy: string | null; createdAt: string | null;
};

export type GoLiveReportInput = {
    fingerprint: string; tier: GoLiveTier; verdict: GoLiveVerdict; report: Record<string, unknown>;
    platformVersion?: string | null; createdBy?: string | null;
};

export type GoLiveAppState = { policy: string | null; baselineAt: string | null; preexisting: boolean };

/**
 * `reasonMsg`: the key and values of a reason Bee Flow gave itself, to read in the reader's language;
 * null for a person's own words and for a row kept before reasons kept a key (read `reason` then).
 */
export type RemovedName = { kind: string; name: string; reason: string; reasonMsg: ReasonMsg | null; createdBy: string | null; createdAt: string | null };
type ReasonMsg = { key: string; values?: Record<string, unknown> };
/** The keys of the reasons Bee Flow gives itself (server/i18n/defaults/en/studio_removed_names.js). */
const REASON_KEYS = 'studio_removed_names.';

/** A test as a publication went live with it. */
export type PublishedTest = { id: string; name: string; revision: number };

export type PublicationSnapshot = {
    id: string; definition: Record<string, unknown> | null; dataModel: Record<string, unknown> | null;
    publishedVersion: number | null; reportId: string | null; createdAt: string | null;
    /** The tests it went live with; null for a publication stamped before they were kept. */
    tests: PublishedTest[] | null;
};

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' ? v : null));
const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const json = (v: unknown): Record<string, unknown> | null => {
    const parsed = typeof v === 'string' ? JSON.parse(v) : v;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
};
const verdictOf = (v: unknown): GoLiveVerdict => (GOLIVE_VERDICTS.includes(v as GoLiveVerdict) ? v as GoLiveVerdict : 'error');

function toReport(row: Record<string, unknown>): GoLiveReportRow {
    return {
        id: String(row.id), appId: String(row.app_id), fingerprint: String(row.fingerprint), tier: String(row.tier) as GoLiveTier,
        verdict: verdictOf(row.verdict), report: json(row.report) ?? {}, platformVersion: text(row.platform_version),
        createdBy: text(row.created_by), createdAt: iso(row.created_at),
    };
}

type Io = { db: Queryable; ready: () => Promise<unknown>; keepDays: () => number; newId: () => string };


/** Adds a report, and drops this app's reports past the retention in the same go. */
async function saveReport(io: Io, appId: string, input: GoLiveReportInput): Promise<GoLiveReportRow> {
    await io.ready();
    const { rows } = await io.db.query(
        `INSERT INTO studio_app_golive_reports (id, app_id, fingerprint, tier, verdict, report, platform_version, created_by)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8) RETURNING *`,
        [io.newId(), appId, input.fingerprint, input.tier, input.verdict, JSON.stringify(input.report ?? {}), input.platformVersion ?? null, input.createdBy ?? null],
    );
    const days = io.keepDays();
    if (days > 0) {
        await io.db.query(
            `DELETE FROM studio_app_golive_reports WHERE app_id = $1 AND created_at < NOW() - ($2::int * INTERVAL '1 day')`,
            [appId, days],
        );
    }
    return toReport(rows[0]);
}

/** The newest report of the app that holds for `fingerprint` with this verdict (default passed). */
async function reportFor(io: Io, appId: string, fingerprint: string, verdict: GoLiveVerdict = 'passed'): Promise<GoLiveReportRow | null> {
    await io.ready();
    const { rows } = await io.db.query(
        `SELECT * FROM studio_app_golive_reports WHERE app_id = $1 AND fingerprint = $2 AND verdict = $3
          ORDER BY created_at DESC, id DESC LIMIT 1`,
        [appId, fingerprint, verdict],
    );
    return rows[0] ? toReport(rows[0]) : null;
}

/** Only complete rounds can be reused. A later inconclusive run also displaces an earlier green. */
async function latestFullReport(io: Io, appId: string, fingerprint: string, lock = false): Promise<GoLiveReportRow | null> {
    await io.ready();
    const { rows } = await io.db.query(
        `SELECT * FROM studio_app_golive_reports WHERE app_id = $1 AND fingerprint = $2 AND tier = 'full'
          ORDER BY created_at DESC, (verdict = 'passed') ASC, id DESC LIMIT 1${lock ? ' FOR SHARE' : ''}`,
        [appId, fingerprint],
    );
    return rows[0] ? toReport(rows[0]) : null;
}

async function latestReport(io: Io, appId: string): Promise<GoLiveReportRow | null> {
    await io.ready();
    const { rows } = await io.db.query(
        `SELECT * FROM studio_app_golive_reports WHERE app_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`, [appId],
    );
    return rows[0] ? toReport(rows[0]) : null;
}

async function getReport(io: Io, appId: string, id: string): Promise<GoLiveReportRow | null> {
    await io.ready();
    const { rows } = await io.db.query(`SELECT * FROM studio_app_golive_reports WHERE app_id = $1 AND id = $2`, [appId, id]);
    return rows[0] ? toReport(rows[0]) : null;
}

async function appState(io: Io, appId: string): Promise<GoLiveAppState | null> {
    await io.ready();
    const { rows } = await io.db.query(
        `SELECT golive_policy, golive_baseline_at, golive_preexisting FROM studio_apps WHERE id = $1`, [appId],
    );
    if (!rows[0]) return null;
    return { policy: text(rows[0].golive_policy), baselineAt: iso(rows[0].golive_baseline_at), preexisting: rows[0].golive_preexisting === true };
}

async function setPolicy(io: Io, appId: string, policy: string | null): Promise<boolean> {
    await io.ready();
    const r = await io.db.query(`UPDATE studio_apps SET golive_policy = $2 WHERE id = $1`, [appId, policy]);
    return (r.rowCount ?? 0) > 0;
}

/** Records the baseline; true only for the one call that recorded it (the exemption holds once). */
async function markBaseline(io: Io, appId: string): Promise<boolean> {
    await io.ready();
    const r = await io.db.query(
        `UPDATE studio_apps SET golive_baseline_at = NOW() WHERE id = $1 AND golive_baseline_at IS NULL`, [appId],
    );
    return (r.rowCount ?? 0) > 0;
}

/** The key and values of a reason, only under the keys of the reasons Bee Flow gives (never one a caller makes up). */
function reasonMsgOf(v: unknown): ReasonMsg | null {
    const m = v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null; // JSONB reads as an object
    if (!m || typeof m.key !== 'string' || !m.key.startsWith(REASON_KEYS)) return null;
    const values = m.values && typeof m.values === 'object' && !Array.isArray(m.values) ? m.values as Record<string, unknown> : null;
    return values ? { key: m.key, values } : { key: m.key };
}

async function listRemovedNames(io: Io, appId: string): Promise<RemovedName[]> {
    await io.ready();
    const { rows } = await io.db.query(
        `SELECT kind, name, reason, reason_msg, created_by, created_at FROM studio_app_removed_names WHERE app_id = $1 ORDER BY kind, name`, [appId],
    );
    return rows.map((r) => ({
        kind: String(r.kind), name: String(r.name), reason: String(r.reason), reasonMsg: reasonMsgOf(r.reason_msg),
        createdBy: text(r.created_by), createdAt: iso(r.created_at),
    }));
}

/** Keeps the reason for each dropped name; a later reason for the same name replaces it. */
async function recordRemovedNames(io: Io, appId: string, names: Array<{ kind: string; name: string; reason: string; reasonMsg?: unknown }>, userId: string | null): Promise<number> {
    await io.ready();
    let n = 0;
    for (const x of names) {
        const reasonMsg = reasonMsgOf(x.reasonMsg);
        await io.db.query(
            `INSERT INTO studio_app_removed_names (app_id, kind, name, reason, reason_msg, created_by) VALUES ($1, $2, $3, $4, $5::jsonb, $6)
             ON CONFLICT (app_id, kind, name) DO UPDATE SET reason = EXCLUDED.reason, reason_msg = EXCLUDED.reason_msg, created_by = EXCLUDED.created_by, created_at = NOW()`,
            [appId, x.kind, x.name, x.reason, reasonMsg ? JSON.stringify(reasonMsg) : null, userId],
        );
        n += 1;
    }
    return n;
}

/**
 * The live publication snapshot of the app (its definition, data model and report), or null: the one
 * `studio_apps.published_snapshot_id` names (a version made live again), else the newest publication.
 */
async function lastPublication(io: Io, appId: string): Promise<PublicationSnapshot | null> {
    await io.ready();
    const { rows } = await io.db.query(
        `SELECT v.id, v.definition, v.data_model, v.published_version, v.report_id, v.published_tests, v.created_at FROM studio_app_versions v
           LEFT JOIN studio_apps a ON a.id = v.app_id
          WHERE v.app_id = $1 AND v.lane = 'published'
          ORDER BY (v.id = a.published_snapshot_id) IS TRUE DESC, v.created_at DESC, v.id DESC LIMIT 1`,
        [appId],
    );
    return rows[0] ? toSnapshot(rows[0]) : null;
}

function toSnapshot(r: Record<string, unknown>): PublicationSnapshot {
    return {
        id: String(r.id), definition: json(r.definition), dataModel: json(r.data_model),
        publishedVersion: r.published_version === null || r.published_version === undefined ? null : Number(r.published_version),
        reportId: text(r.report_id), createdAt: iso(r.created_at), tests: testsOf(r.published_tests),
    };
}

function testsOf(v: unknown): PublishedTest[] | null {
    const list = typeof v === 'string' ? (JSON.parse(v) as unknown) : v;
    if (!Array.isArray(list)) return null;
    return list.filter((t): t is Record<string, unknown> => !!t && typeof t === 'object' && typeof (t as Record<string, unknown>).id === 'string')
        .map((t) => ({ id: String(t.id), name: typeof t.name === 'string' ? t.name : '', revision: Number(t.revision ?? 0) }));
}

/** One publication snapshot of the app by its id; null for a checkpoint or a row of another app. */
async function publicationById(io: Io, appId: string, versionId: string): Promise<PublicationSnapshot | null> {
    await io.ready();
    const { rows } = await io.db.query(
        `SELECT id, definition, data_model, published_version, report_id, published_tests, created_at FROM studio_app_versions
          WHERE app_id = $1 AND id = $2 AND lane = 'published'`,
        [appId, versionId],
    );
    return rows[0] ? toSnapshot(rows[0]) : null;
}

/** A table of a publication's data model as the history names it: its id, key and name, no fields. */
export type PublishedTable = { id?: unknown; key?: unknown; name?: unknown };

/**
 * The tables (id, key, name) of the data model stamped on each of `versionIds`, publications of the
 * app, in one query: the history reads only their names, never the whole snapshot.
 */
async function publishedTables(io: Io, appId: string, versionIds: string[]): Promise<Map<string, PublishedTable[]>> {
    const out = new Map<string, PublishedTable[]>();
    if (!versionIds.length) return out;
    await io.ready();
    const { rows } = await io.db.query(
        `SELECT v.id,
                (SELECT jsonb_agg(jsonb_build_object('id', t.value->'id', 'key', t.value->'key', 'name', t.value->'name'))
                   FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v.data_model->'tables') = 'array' THEN v.data_model->'tables' ELSE '[]'::jsonb END) AS t(value)
                  WHERE jsonb_typeof(t.value) = 'object') AS tables
           FROM studio_app_versions v
          WHERE v.app_id = $1 AND v.lane = 'published' AND v.data_model IS NOT NULL AND v.id = ANY($2::text[])`,
        [appId, versionIds],
    );
    for (const r of rows) {
        const list: unknown = typeof r.tables === 'string' ? JSON.parse(r.tables) : r.tables;
        out.set(String(r.id), Array.isArray(list) ? list as PublishedTable[] : []);
    }
    return out;
}

export type PublishedRow = {
    id: string; publishedVersion: number | null; createdAt: string | null; live: boolean;
    /** The report the publication went live with: its verdict and when it was made, or null. */
    report: { id: string; verdict: GoLiveVerdict; checkedAt: string | null } | null;
    /** Whether the data model stamped on the publication is the model of now (false when none was stamped). */
    sameModel: boolean;
};

/**
 * The publications of the app, newest first, each with its report and whether it was checked on the
 * data model of now (`currentModel`, compared as jsonb). The live one is the snapshot the app points
 * at, else the newest publication of a published app.
 */
async function publishedRows(io: Io, appId: string, currentModel: unknown): Promise<PublishedRow[]> {
    await io.ready();
    const { rows } = await io.db.query(
        `SELECT v.id, v.published_version, v.created_at, (v.id = a.published_snapshot_id AND a.is_published) IS TRUE AS pointed,
                a.published_snapshot_id IS NULL AND a.is_published IS TRUE AS newest_is_live,
                (v.data_model IS NOT NULL AND v.data_model = $2::jsonb) AS same_model,
                r.id AS report_id, r.verdict, r.created_at AS checked_at
           FROM studio_app_versions v
           LEFT JOIN studio_apps a ON a.id = v.app_id
           LEFT JOIN studio_app_golive_reports r ON r.id = v.report_id AND r.app_id = v.app_id
          WHERE v.app_id = $1 AND v.lane = 'published'
          ORDER BY v.created_at DESC, v.id DESC`,
        [appId, JSON.stringify(currentModel ?? {})],
    );
    return rows.map((r, i) => ({
        id: String(r.id),
        publishedVersion: r.published_version === null || r.published_version === undefined ? null : Number(r.published_version),
        createdAt: iso(r.created_at),
        live: r.pointed === true || (i === 0 && r.newest_is_live === true),
        report: r.report_id ? { id: String(r.report_id), verdict: verdictOf(r.verdict), checkedAt: iso(r.checked_at) } : null,
        sameModel: r.same_model === true,
    }));
}

/**
 * Stamps the app's newest publication snapshot with the data model, the version, the report and the
 * tests it went live with (the next publication compares against them).
 */
async function stampPublication(io: Io, appId: string, stamp: { snapshotId?: string; dataModel?: unknown; publishedVersion?: number | null; reportId?: string | null; tests?: PublishedTest[] }): Promise<boolean> {
    await io.ready();
    const r = await io.db.query(
        `UPDATE studio_app_versions SET data_model = COALESCE($2::jsonb, data_model), published_version = COALESCE($3::int, published_version),
                report_id = COALESCE($4, report_id), published_tests = COALESCE($5::jsonb, published_tests)
          WHERE app_id = $1 AND lane = 'published'
            AND id = COALESCE($6::text, (SELECT id FROM studio_app_versions WHERE app_id = $1 AND lane = 'published' ORDER BY created_at DESC, id DESC LIMIT 1))`,
        [appId, stamp.dataModel === undefined ? null : JSON.stringify(stamp.dataModel), stamp.publishedVersion ?? null, stamp.reportId ?? null,
            stamp.tests === undefined ? null : JSON.stringify(stamp.tests), stamp.snapshotId ?? null],
    );
    return (r.rowCount ?? 0) > 0;
}

/** The decided requests for a second person about this app (source app_golive), newest first. */
async function approvalsOf(io: Io, appId: string): Promise<Array<{ id: string; status: string; context: Record<string, unknown> | null; requestedBy: string | null; decidedBy: string | null }>> {
    await io.ready();
    const { rows } = await io.db.query(
        `SELECT id, status, context, requested_by, decided_by FROM automation_approvals
          WHERE studio_app_id = $1 AND source = 'app_golive' AND status = 'approved'
          ORDER BY created_at DESC LIMIT 100`,
        [appId],
    );
    return rows.map((r) => ({ id: String(r.id), status: String(r.status), context: json(r.context), requestedBy: text(r.requested_by), decidedBy: text(r.decided_by) }));
}

export function makeGoLiveReportStore(db: Queryable, opts: { ready?: () => Promise<unknown>; keepDays?: () => number; newId?: () => string } = {}) {
    const io: Io = {
        db, ready: opts.ready ?? (async () => {}), keepDays: opts.keepDays ?? (() => 365),
        newId: opts.newId ?? (() => `glr_${crypto.randomUUID()}`),
    };
    return {
        saveReport: (...a: DropIo<typeof saveReport>) => saveReport(io, ...a),
        reportFor: (...a: DropIo<typeof reportFor>) => reportFor(io, ...a),
        latestFullReport: (...a: DropIo<typeof latestFullReport>) => latestFullReport(io, ...a),
        latestReport: (...a: DropIo<typeof latestReport>) => latestReport(io, ...a),
        getReport: (...a: DropIo<typeof getReport>) => getReport(io, ...a),
        appState: (...a: DropIo<typeof appState>) => appState(io, ...a),
        setPolicy: (...a: DropIo<typeof setPolicy>) => setPolicy(io, ...a),
        markBaseline: (...a: DropIo<typeof markBaseline>) => markBaseline(io, ...a),
        listRemovedNames: (...a: DropIo<typeof listRemovedNames>) => listRemovedNames(io, ...a),
        recordRemovedNames: (...a: DropIo<typeof recordRemovedNames>) => recordRemovedNames(io, ...a),
        lastPublication: (...a: DropIo<typeof lastPublication>) => lastPublication(io, ...a),
        publishedRows: (...a: DropIo<typeof publishedRows>) => publishedRows(io, ...a),
        publishedTables: (...a: DropIo<typeof publishedTables>) => publishedTables(io, ...a),
        publicationById: (...a: DropIo<typeof publicationById>) => publicationById(io, ...a),
        stampPublication: (...a: DropIo<typeof stampPublication>) => stampPublication(io, ...a),
        approvalsOf: (...a: DropIo<typeof approvalsOf>) => approvalsOf(io, ...a),
    };
}

type DropIo<F> = F extends (io: Io, ...rest: infer R) => unknown ? R : never;

export type GoLiveReportStore = ReturnType<typeof makeGoLiveReportStore>;

let singleton: GoLiveReportStore | null = null;

/** The store on the server's database (STUDIO_APP_GOLIVE_REPORT_DAYS: 365, 0 = keep every report). */
export function goLiveReportStore(): GoLiveReportStore {
    if (!singleton) {
        const dbMod = nodeRequire('../../db') as { run: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }> };
        const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, fallback: number, o?: { min?: number }) => number };
        singleton = makeGoLiveReportStore(
            { query: (sql, params) => dbMod.run(sql, params) },
            {
                ready: () => (nodeRequire('./schema') as { initDB: () => Promise<unknown> }).initDB(),
                keepDays: () => envInt('STUDIO_APP_GOLIVE_REPORT_DAYS', 365, { min: 0 }),
            },
        );
    }
    return singleton;
}
