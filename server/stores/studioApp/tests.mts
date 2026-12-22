/**
 * stores/studioApp/tests.mts: the tests of an app, of every kind (studio_app_tests), and one
 * immutable row per save of a test (studio_app_test_revisions). DDL and the one-time copy of the
 * old saved action tests are in ./schema.js; the kinds in appStudio/appTests/kinds.mts.
 *
 *   listTests            the app's tests, narrowed by kind, target, name, id or last status
 *   getTest              one test by id
 *   upsertTest           insert, or replace the spec (and intent) of the test with the same kind,
 *                        target and name; a change adds a revision, an unchanged save does not
 *   repairTestData       replace the given rows of one exact action test revision
 *   confirmTest          a person confirms the intent (one sentence) of a test
 *   deleteTest           by id
 *   countTests           how many tests the app has (the STUDIO_APP_TESTS_MAX cap)
 *   recordTestStatuses   the outcome of a run, per test id (status, run id, touch set)
 *   listRevisions        the saves of one test, newest first
 *   importTests          the tests of an exported app, template or Solution, with their revisions
 *
 * Every query is keyed by the app id the caller has ALREADY authorised; a test of another app is
 * unreachable through every accessor. Revisions beyond `revisionsMax()` (STUDIO_APP_TEST_REVISIONS,
 * resolved by the caller; 0 = keep every one) are dropped oldest first, in the statement that adds
 * one. Plain TypeScript that imports nothing: the database arrives as `db`, the init as `ready`.
 */

export interface Queryable {
    query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null; affectedRows?: number }>;
}

export type TestOrigin = 'person' | 'ai' | 'characterise';
export const TEST_ORIGINS: readonly TestOrigin[] = Object.freeze(['person', 'ai', 'characterise']);

// A small, non-sensitive receipt travels with the version it describes. Older rows have none.
export type TestResult = { roundId: string; ms: number; paths: string[]; code?: string };
type TestStatusUpdate = {
    id: string; status: string; revision?: number; release?: string; runId?: string | null; touch?: unknown; result?: TestResult;
};

export type TestRow = {
    id: string; appId: string; kind: string; target: Record<string, unknown>; targetKey: string; name: string;
    spec: Record<string, unknown>; revision: number; origin: TestOrigin; intent: string | null;
    confirmedBy: string | null; confirmedAt: string | null; touch: Record<string, unknown> | null;
    lastStatus: string | null; lastRunAt: string | null; lastRunId: string | null;
    lastRelease?: { fingerprint: string; revision: number; result?: TestResult } | null;
    createdBy: string | null; updatedBy: string | null; createdAt: string | null; updatedAt: string | null;
};

export type RevisionRow = {
    revision: number; spec: Record<string, unknown>; intent: string | null; origin: TestOrigin;
    createdBy: string | null; createdAt: string | null;
};

type SeenTest = Pick<TestRow, 'id' | 'revision' | 'confirmedBy'>;
export class TestEditConflict extends Error {
    constructor() { super('The saved test changed before this edit could be applied.'); }
}

export type TestInput = {
    kind: string; target: Record<string, unknown>; targetKey: string; name: string; spec: unknown;
    intent?: string | null; clearIntent?: boolean; origin: TestOrigin; userId: string;
};

export type ImportedTest = {
    kind: string; target: Record<string, unknown>; targetKey: string; name: string; spec: unknown;
    intent: string | null; origin: TestOrigin; revision: number;
    revisions: Array<{ revision: number; spec: unknown; intent: string | null; origin: TestOrigin }>;
};

const changed = (r: { rowCount?: number | null; affectedRows?: number }): number => r.rowCount ?? r.affectedRows ?? 0;
const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' ? v : null));
const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const json = (v: unknown): Record<string, unknown> | null => {
    const parsed = typeof v === 'string' ? JSON.parse(v) : v;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
};
const originOf = (v: unknown): TestOrigin => (TEST_ORIGINS.includes(v as TestOrigin) ? v as TestOrigin : 'person');

function readResult(raw: unknown): TestResult | undefined {
    const r = json(raw);
    if (!r || typeof r.roundId !== 'string' || typeof r.ms !== 'number' || !Array.isArray(r.paths)) return;
    const paths = r.paths.filter((path): path is string => typeof path === 'string').slice(0, 3);
    return { roundId: r.roundId, ms: r.ms, paths, ...(typeof r.code === 'string' ? { code: r.code } : {}) };
}

function toTest(row: Record<string, unknown>): TestRow {
    const last = json(row.last_release);
    const result = readResult(last?.result);
    return {
        id: String(row.id), appId: String(row.app_id), kind: String(row.kind), target: json(row.target) ?? {},
        targetKey: String(row.target_key), name: String(row.name), spec: json(row.spec) ?? {},
        revision: Number(row.revision ?? 1), origin: originOf(row.origin), intent: text(row.intent),
        confirmedBy: text(row.confirmed_by), confirmedAt: iso(row.confirmed_at), touch: json(row.touch),
        lastStatus: text(row.last_status), lastRunAt: iso(row.last_run_at), lastRunId: text(row.last_run_id),
        lastRelease: typeof last?.fingerprint === 'string' ? { fingerprint: last.fingerprint, revision: Number(last.revision), ...(result ? { result } : {}) } : null,
        createdBy: text(row.created_by), updatedBy: text(row.updated_by), createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
    };
}

function toRevision(row: Record<string, unknown>): RevisionRow {
    return {
        revision: Number(row.revision), spec: json(row.spec) ?? {}, intent: text(row.intent), origin: originOf(row.origin),
        createdBy: text(row.created_by), createdAt: iso(row.created_at),
    };
}

const newId = (prefix: string): string => `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, '')}`;

export type TestFilter = { kinds?: string[]; targetKeys?: string[]; names?: string[]; ids?: string[]; statuses?: string[] };

const listOrNull = (v: string[] | undefined): string[] | null => (Array.isArray(v) && v.length ? v : null);

/**
 * The upsert: one statement, so the test and its revision land together. A save that changes
 * neither the spec nor the intent keeps the revision; a changed intent drops the confirmation.
 */
const UPSERT_SQL = `
    WITH up AS (
        INSERT INTO studio_app_tests (id, app_id, kind, target, target_key, name, spec, revision, origin, intent, created_by, updated_by)
        SELECT $1, $2, $3, $4::jsonb, $5, $6, $7::jsonb, 1, $8, $9, $10, $10
         WHERE $13::text IS NULL OR EXISTS (
             SELECT 1 FROM studio_app_tests
              WHERE app_id = $2 AND id = $13 AND kind = $3 AND target_key = $5 AND name = $6
                AND revision = $14::int AND confirmed_by IS NOT DISTINCT FROM $15::text AND undone_at IS NULL
              FOR UPDATE
         )
        ON CONFLICT (app_id, kind, target_key, name) WHERE undone_at IS NULL DO UPDATE SET
            draft_change = NULL,
            spec = EXCLUDED.spec,
            target = EXCLUDED.target,
            intent = CASE WHEN $16::boolean THEN EXCLUDED.intent ELSE studio_app_tests.intent END,
            revision = studio_app_tests.revision + CASE
                WHEN studio_app_tests.spec IS DISTINCT FROM EXCLUDED.spec OR studio_app_tests.target IS DISTINCT FROM EXCLUDED.target
                  OR ($16::boolean AND studio_app_tests.intent IS DISTINCT FROM EXCLUDED.intent) THEN 1 ELSE 0 END,
            confirmed_by = CASE WHEN $16::boolean AND studio_app_tests.intent IS DISTINCT FROM EXCLUDED.intent
                THEN NULL ELSE studio_app_tests.confirmed_by END,
            confirmed_at = CASE WHEN $16::boolean AND studio_app_tests.intent IS DISTINCT FROM EXCLUDED.intent
                THEN NULL ELSE studio_app_tests.confirmed_at END,
            updated_by = EXCLUDED.updated_by,
            updated_at = NOW()
        WHERE $14::int IS NULL OR (studio_app_tests.id = $13 AND studio_app_tests.revision = $14
              AND studio_app_tests.confirmed_by IS NOT DISTINCT FROM $15::text)
        RETURNING *, (xmax = 0) AS inserted
    ),
    rev AS (
        INSERT INTO studio_app_test_revisions (id, test_id, app_id, revision, spec, intent, origin, created_by)
        SELECT $11 || '_' || up.revision, up.id, up.app_id, up.revision, up.spec, up.intent, $8, $10 FROM up
        ON CONFLICT (test_id, revision) DO NOTHING
        RETURNING revision
    ),
    pruned AS (
        DELETE FROM studio_app_test_revisions r USING up
         WHERE $12::int > 0 AND r.test_id = up.id AND r.revision <= up.revision - $12::int
        RETURNING r.id
    )
    SELECT up.*, (SELECT COUNT(*)::int FROM rev) AS revision_added FROM up`;

/** Save a scoped test update, its revision and the history pruning in one statement. */
function revisionUpdateSql(update: string, origin: 'person' | 'ai'): string {
    return `
    WITH up AS (${update}),
    rev AS (
        INSERT INTO studio_app_test_revisions (id, test_id, app_id, revision, spec, intent, origin, created_by)
        SELECT $5 || '_' || up.revision, up.id, up.app_id, up.revision, up.spec, up.intent, '${origin}', $4 FROM up
        ${origin === 'person' ? 'ON CONFLICT (test_id, revision) DO NOTHING' : ''}
        RETURNING revision
    ),
    pruned AS (
        DELETE FROM studio_app_test_revisions r USING up
         WHERE $6::int > 0 AND r.test_id = up.id AND r.revision <= up.revision - $6::int
        RETURNING r.id
    )
    SELECT * FROM up`;
}

const CONFIRM_SQL = revisionUpdateSql(`
        UPDATE studio_app_tests
           SET revision = revision + CASE WHEN intent IS DISTINCT FROM $3 THEN 1 ELSE 0 END,
               intent = $3, confirmed_by = $4, confirmed_at = NOW(), updated_by = $4, updated_at = NOW(), draft_change = NULL
         WHERE app_id = $1 AND id = $2 AND undone_at IS NULL AND ($7::int IS NULL OR revision = $7::int)
        RETURNING *
`, 'person');

const REPAIR_DATA_SQL = revisionUpdateSql(`
        UPDATE studio_app_tests
           SET spec = CASE WHEN $3::jsonb = '{}'::jsonb THEN spec - 'given' ELSE jsonb_set(spec, '{given}', $3::jsonb) END,
               revision = revision + 1, updated_by = $4, updated_at = NOW(),
               confirmed_by = NULL, confirmed_at = NULL,
               last_status = NULL, last_run_at = NULL, last_run_id = NULL, last_release = NULL, touch = NULL
         WHERE app_id = $1 AND id = $2 AND kind = 'action' AND undone_at IS NULL AND revision = $7::int
           AND confirmed_by IS NOT DISTINCT FROM $8::text
           AND COALESCE(NULLIF(spec->'given', 'null'::jsonb), '{}'::jsonb) IS DISTINCT FROM $3::jsonb
        RETURNING *
`, 'ai');

type Ready = () => Promise<unknown>;

/** The read side of the store: the tests of an app, one test, how many, and the saves of one test. */
export function makeTestReads(db: Queryable, ready: Ready) {
    /** The app's tests in a stable order (kind, target, name); filters are ANDed, each a list. */
    async function listTests(appId: string, filter: TestFilter = {}): Promise<TestRow[]> {
        await ready();
        const { rows } = await db.query(
            `SELECT * FROM studio_app_tests
              WHERE app_id = $1 AND undone_at IS NULL
                AND ($2::text[] IS NULL OR kind = ANY($2::text[]))
                AND ($3::text[] IS NULL OR target_key = ANY($3::text[]))
                AND ($4::text[] IS NULL OR name = ANY($4::text[]))
                AND ($5::text[] IS NULL OR id = ANY($5::text[]))
                AND ($6::text[] IS NULL OR COALESCE(last_status, 'not_run') = ANY($6::text[]))
              ORDER BY kind, target_key, name, id`,
            [appId, listOrNull(filter.kinds), listOrNull(filter.targetKeys), listOrNull(filter.names), listOrNull(filter.ids), listOrNull(filter.statuses)],
        );
        return rows.map(toTest);
    }

    async function getTest(appId: string, id: string): Promise<TestRow | null> {
        await ready();
        const { rows } = await db.query('SELECT * FROM studio_app_tests WHERE app_id = $1 AND id = $2 AND undone_at IS NULL', [appId, id]);
        return rows[0] ? toTest(rows[0]) : null;
    }

    async function countTests(appId: string): Promise<number> {
        await ready();
        const { rows } = await db.query('SELECT COUNT(*)::int AS n FROM studio_app_tests WHERE app_id = $1 AND undone_at IS NULL', [appId]);
        return Number(rows[0]?.n ?? 0);
    }

    async function listRevisions(appId: string, testId: string): Promise<RevisionRow[]> {
        await ready();
        const { rows } = await db.query(
            `SELECT r.* FROM studio_app_test_revisions r
              JOIN studio_app_tests t ON t.id = r.test_id AND t.app_id = r.app_id
              WHERE r.app_id = $1 AND r.test_id = $2 AND t.undone_at IS NULL ORDER BY r.revision DESC`,
            [appId, testId],
        );
        return rows.map(toRevision);
    }

    return { listTests, getTest, countTests, listRevisions };
}

/** The write side: save, confirm and delete a test, and write the outcome of a run back. */
export function makeTestWrites(db: Queryable, ready: Ready, revisionsMax: () => number, nextId = () => newId('sat')) {
    /** When a caller checked a test, only update that exact revision and confirmation. A null
     * snapshot means the name was unused. Only callers without a snapshot upsert unconditionally. */
    async function upsertTest(appId: string, t: TestInput, seen?: SeenTest | null): Promise<{ test: TestRow; created: boolean; revisionAdded: boolean }> {
        await ready();
        const max = Math.max(0, Math.floor(Number(revisionsMax()) || 0));
        const { rows } = await db.query(UPSERT_SQL, [
            nextId(), appId, t.kind, JSON.stringify(t.target ?? {}), t.targetKey, t.name, JSON.stringify(t.spec ?? {}),
            originOf(t.origin), t.intent ?? null, t.userId, newId('str'), max,
            seen?.id ?? null, seen === null ? 0 : seen?.revision ?? null, seen?.confirmedBy ?? null,
            t.intent != null || t.clearIntent === true,
        ]);
        if (!rows.length) throw new TestEditConflict();
        const row = rows[0] as Record<string, unknown>;
        return { test: toTest(row), created: row.inserted === true, revisionAdded: Number(row.revision_added) > 0 };
    }

    /** Replace the given rows of an exact revision. No insert or update is possible on a miss. */
    async function repairTestData(appId: string, seen: SeenTest, given: Record<string, unknown[]>, userId: string): Promise<number | null> {
        await ready();
        const max = Math.max(0, Math.floor(Number(revisionsMax()) || 0));
        const { rows } = await db.query(REPAIR_DATA_SQL, [
            appId, seen.id, JSON.stringify(given), userId, newId('str'), max, seen.revision, seen.confirmedBy,
        ]);
        return rows[0] ? Number(rows[0].revision) : null;
    }

    /** A person confirms what the test is for; a new sentence adds a revision. */
    async function confirmTest(appId: string, id: string, userId: string, intent: string, revision?: number): Promise<TestRow | null> {
        await ready();
        const max = Math.max(0, Math.floor(Number(revisionsMax()) || 0));
        const { rows } = await db.query(CONFIRM_SQL, [appId, id, intent, userId, newId('str'), max, revision ?? null]);
        return rows[0] ? toTest(rows[0]) : null;
    }

    async function deleteTest(appId: string, id: string, seen?: SeenTest): Promise<boolean> {
        await ready();
        return changed(await db.query(
            `DELETE FROM studio_app_tests WHERE app_id = $1 AND id = $2 AND undone_at IS NULL
              AND ($3::int IS NULL OR (revision = $3 AND confirmed_by IS NOT DISTINCT FROM $4::text))`,
            [appId, id, seen?.revision ?? null, seen?.confirmedBy ?? null],
        )) > 0;
    }

    /** A run that finishes after an edit cannot replace the outcome of the new test revision. */
    async function recordTestStatuses(appId: string, statuses: TestStatusUpdate[]): Promise<number> {
        if (!statuses.length) return 0;
        await ready();
        return changed(await db.query(
            `UPDATE studio_app_tests t
                SET last_status = u.status, last_run_at = NOW(), last_run_id = u.run_id,
                    last_release = CASE WHEN u.fingerprint IS NOT NULL THEN jsonb_strip_nulls(jsonb_build_object(
                        'fingerprint', u.fingerprint, 'revision', t.revision, 'result', u.result::jsonb)) END,
                    touch = COALESCE(u.touch::jsonb, t.touch)
               FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::int[], $7::text[], $8::text[]) AS u(id, status, run_id, touch, revision, fingerprint, result)
              WHERE t.app_id = $1 AND t.id = u.id AND t.undone_at IS NULL AND (u.revision IS NULL OR t.revision = u.revision)`,
            [
                appId, statuses.map((s) => s.id), statuses.map((s) => s.status), statuses.map((s) => s.runId ?? null),
                statuses.map((s) => (s.touch === undefined || s.touch === null ? null : JSON.stringify(s.touch))),
                statuses.map((s) => s.revision ?? null), statuses.map((s) => s.release ?? null),
                statuses.map(s => s.result ? JSON.stringify(s.result) : null),
            ],
        ));
    }

    return { upsertTest, repairTestData, confirmTest, deleteTest, recordTestStatuses };
}

/** The import of tests with their history, into a freshly created app. */
export function makeTestImport(db: Queryable, ready: Ready) {
    /**
     * The tests of an exported app, template or Solution, into a freshly created app: each test
     * keeps its revision number and history; who wrote them is the importer. A test whose kind +
     * target + name already exists is left as it is. One statement per test.
     */
    async function importTests(appId: string, tests: ImportedTest[], userId: string): Promise<number> {
        if (!tests.length) return 0;
        await ready();
        let added = 0;
        for (const t of tests) {
            const revisions = t.revisions.length ? t.revisions : [{ revision: t.revision, spec: t.spec, intent: t.intent, origin: t.origin }];
            const { rows } = await db.query(
                `WITH up AS (
                    INSERT INTO studio_app_tests (id, app_id, kind, target, target_key, name, spec, revision, origin, intent, created_by, updated_by)
                    VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7::jsonb, $8, $9, $10, $11, $11)
                    ON CONFLICT (app_id, kind, target_key, name) WHERE undone_at IS NULL DO NOTHING
                    RETURNING id, app_id
                ),
                rev AS (
                    INSERT INTO studio_app_test_revisions (id, test_id, app_id, revision, spec, intent, origin, created_by)
                    SELECT up.id || '_' || r.revision, up.id, up.app_id, r.revision, r.spec, r.intent, r.origin, $11
                      FROM up, jsonb_to_recordset($12::jsonb) AS r(revision int, spec jsonb, intent text, origin text)
                    ON CONFLICT (test_id, revision) DO NOTHING
                    RETURNING 1
                )
                SELECT COUNT(*)::int AS n FROM up`,
                [
                    newId('sat'), appId, t.kind, JSON.stringify(t.target ?? {}), t.targetKey, t.name, JSON.stringify(t.spec ?? {}),
                    Math.max(1, Math.floor(Number(t.revision) || 1)), originOf(t.origin), t.intent ?? null, userId,
                    JSON.stringify(revisions.map((r) => ({ revision: r.revision, spec: r.spec ?? {}, intent: r.intent ?? null, origin: originOf(r.origin) }))),
                ],
            );
            added += Number(rows[0]?.n ?? 0);
        }
        return added;
    }

    return { importTests };
}

/** The store of an app's tests: the read side, the write side and the import, on one database. */
export function makeTestStore(db: Queryable, opts: { ready?: Ready; revisionsMax?: () => number } = {}) {
    const ready = opts.ready ?? (async () => {});
    const { listTests, getTest, countTests, listRevisions } = makeTestReads(db, ready);
    const { upsertTest, repairTestData, confirmTest, deleteTest, recordTestStatuses } = makeTestWrites(db, ready, opts.revisionsMax ?? (() => 50));
    const { importTests } = makeTestImport(db, ready);
    return { listTests, getTest, upsertTest, repairTestData, confirmTest, deleteTest, countTests, recordTestStatuses, listRevisions, importTests };
}

export type TestStore = ReturnType<typeof makeTestStore>;
