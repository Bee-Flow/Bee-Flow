/**
 * stores/studioApp/testFixtures.mts: the test data of an app and the row of its test twin.
 *
 *   studio_app_test_fixtures  per app, set and part: the rows a test starts from, per table
 *                             (`part` 'rows', `table_id` the table), and the personas a test acts
 *                             as (`part` 'personas', `table_id` ''), with who wrote it last
 *                             (`created_by`, cleared when that account is erased). Synthetic data a person or
 *                             the AI wrote from the data model; a person can still type a real
 *                             value, so the erase of a person reaches it (appStudio/goLive/fixtures.mts).
 *   studio_app_twins          per app, its twin: the app row (studio_apps.twin_of) the tests write
 *                             in, the model and the test data it was built from (hashes), who
 *                             holds it now (`busy_until`, one test run at a time) and when it was
 *                             last used (an idle twin goes after STUDIO_APP_TWIN_IDLE_DAYS).
 *
 * The twin row in studio_apps: `user_id` 'twin:<appId>' (nobody signs in as that), the
 * organisation of the app, never published, `twin_of` the app (ON DELETE CASCADE). Every query is
 * keyed by an app id the caller has ALREADY authorised. Plain TypeScript that imports nothing: the
 * database arrives as `db`, the init as `ready`.
 */

export interface Queryable {
    query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null; affectedRows?: number }>;
}

export const FIXTURES_DDL = `
        CREATE TABLE IF NOT EXISTS studio_app_test_fixtures (
            app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
            set_key TEXT NOT NULL DEFAULT 'default',
            part TEXT NOT NULL,
            table_id TEXT NOT NULL DEFAULT '',
            data JSONB NOT NULL DEFAULT '[]'::jsonb,
            item_count INTEGER NOT NULL DEFAULT 0,
            created_by TEXT,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (app_id, set_key, part, table_id)
        );
        CREATE TABLE IF NOT EXISTS studio_app_twins (
            app_id TEXT PRIMARY KEY REFERENCES studio_apps(id) ON DELETE CASCADE,
            twin_id TEXT NOT NULL UNIQUE REFERENCES studio_apps(id) ON DELETE CASCADE,
            model_hash TEXT,
            seed_hash TEXT,
            dirty BOOLEAN NOT NULL DEFAULT FALSE,
            busy_until TIMESTAMPTZ,
            used_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        ALTER TABLE studio_app_twins ADD COLUMN IF NOT EXISTS busy_by TEXT;
`;

/**
 * One twin per app, by the database. Two first runs at once could make two twin rows before this
 * index: the row the twin state names is kept (else the oldest), the others go (their schema, if
 * one was made, is left to the operator), then the index holds it.
 */
export const TWIN_UNIQUE_DDL = `
        DELETE FROM studio_apps d
         WHERE d.twin_of IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM studio_app_twins s WHERE s.twin_id = d.id)
           AND EXISTS (SELECT 1 FROM studio_apps k WHERE k.twin_of = d.twin_of AND k.id <> d.id
                         AND (EXISTS (SELECT 1 FROM studio_app_twins s2 WHERE s2.twin_id = k.id)
                              OR k.created_at < d.created_at OR (k.created_at = d.created_at AND k.id < d.id)));
        CREATE UNIQUE INDEX IF NOT EXISTS uq_studio_apps_twin_of ON studio_apps(twin_of) WHERE twin_of IS NOT NULL;
`;

/** The column on studio_apps that makes a row a twin (run as an additive ALTER by ./schema.js). */
export const TWIN_COLUMNS: readonly string[] = Object.freeze([
    'ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS twin_of TEXT REFERENCES studio_apps(id) ON DELETE CASCADE',
    'CREATE INDEX IF NOT EXISTS idx_studio_apps_twin_of ON studio_apps(twin_of) WHERE twin_of IS NOT NULL',
]);

export type FixturePart = 'rows' | 'personas';
export type FixtureRow = { setKey: string; part: FixturePart; tableId: string; data: unknown[]; count: number; writtenBy: string | null; updatedAt: string | null };
export type TwinRow = { appId: string; twinId: string; modelHash: string | null; seedHash: string | null; dirty: boolean; busyUntil: string | null; busyBy?: string | null; usedAt: string | null };
export type TwinApp = { id: string; userId: string; organizationId: string | null; name: string; definition: unknown; engine: string; dataDatabase: string };

/** The owner id of a twin row: nobody signs in as it. */
export const twinOwnerOf = (appId: string): string => `twin:${appId}`;
export const isTwinOwner = (userId: unknown): boolean => typeof userId === 'string' && userId.startsWith('twin:');

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' ? v : null));
const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const list = (v: unknown): unknown[] => {
    const parsed = typeof v === 'string' ? JSON.parse(v) : v;
    return Array.isArray(parsed) ? parsed : [];
};
const changed = (r: { rowCount?: number | null; affectedRows?: number }): number => r.rowCount ?? r.affectedRows ?? 0;

function toFixture(row: Record<string, unknown>): FixtureRow {
    return {
        setKey: String(row.set_key), part: row.part === 'personas' ? 'personas' : 'rows', tableId: String(row.table_id ?? ''),
        data: list(row.data), count: Number(row.item_count ?? 0), writtenBy: text(row.created_by), updatedAt: iso(row.updated_at),
    };
}

function toTwin(row: Record<string, unknown>): TwinRow {
    return {
        appId: String(row.app_id), twinId: String(row.twin_id), modelHash: text(row.model_hash), seedHash: text(row.seed_hash),
        dirty: row.dirty === true, busyUntil: iso(row.busy_until), busyBy: text(row.busy_by), usedAt: iso(row.used_at),
    };
}

/** Where one part of the test data is: its set, its kind, and the table of a part of rows ('' for the personas). */
export type PartRef = { setKey: string; part: FixturePart; tableId: string };

/** The queries of the test data. */
function makeFixtureQueries(db: Queryable, ready: () => Promise<unknown>, tx: Transaction) {
    /** Every part of the app's test data (one set, or all sets), tables in id order. */
    async function listFixtures(appId: string, setKey?: string): Promise<FixtureRow[]> {
        await ready();
        const { rows } = await db.query(
            `SELECT set_key, part, table_id, data, item_count, created_by, updated_at FROM studio_app_test_fixtures
              WHERE app_id = $1 AND ($2::text IS NULL OR set_key = $2) ORDER BY set_key, part, table_id`,
            [appId, setKey ?? null],
        );
        return rows.map(toFixture);
    }

    /** Rows of test data the app holds now, every set and table, `except` one part left out (it is about to be replaced). */
    async function countRows(appId: string, except?: { setKey: string; tableId: string }): Promise<number> {
        await ready();
        const { rows } = await db.query(
            `SELECT COALESCE(SUM(item_count), 0)::int AS n FROM studio_app_test_fixtures
              WHERE app_id = $1 AND part = 'rows' AND NOT (set_key = $2 AND table_id = $3)`,
            [appId, except?.setKey ?? '', except?.tableId ?? '\u0000'],
        );
        return Number(rows[0]?.n ?? 0);
    }

    /** Replace one part (the rows of one table, or the personas); an empty list removes it. */
    async function putPart(appId: string, ref: PartRef, data: unknown[], userId: string | null): Promise<void> {
        await ready();
        await putPartOn(db, appId, ref, data, userId);
    }

    /**
     * Write parts of one app's test data under a lock of that app, only when the rows of every set
     * and table together stay within `max` (0 = no limit): the rows already there count, the parts
     * written replace theirs. Answers the total, or `over` with the total it would make.
     */
    async function putPartsCapped(appId: string, parts: ReadonlyArray<{ ref: PartRef; data: unknown[] }>, userId: string | null, max: number): Promise<{ total: number } | { over: number }> {
        await ready();
        return tx(async (q) => {
            await q.query(`SELECT pg_advisory_xact_lock(hashtext('studio_app_test_fixtures'), hashtext($1))`, [appId]);
            const { rows } = await q.query(`SELECT set_key, table_id, item_count FROM studio_app_test_fixtures WHERE app_id = $1 AND part = 'rows'`, [appId]);
            const replaced = new Set(parts.filter((p) => p.ref.part === 'rows').map((p) => `${p.ref.setKey}\n${p.ref.tableId}`));
            const kept = rows.filter((r) => !replaced.has(`${String(r.set_key)}\n${String(r.table_id)}`)).reduce((n, r) => n + (Number(r.item_count) || 0), 0);
            const total = kept + parts.filter((p) => p.ref.part === 'rows').reduce((n, p) => n + p.data.length, 0);
            if (max > 0 && total > max) return { over: total };
            for (const p of parts) await putPartOn(q, appId, p.ref, p.data, userId);
            return { total };
        });
    }

    async function putPartOn(q: Queryable, appId: string, ref: PartRef, data: unknown[], userId: string | null): Promise<void> {
        const { setKey, part, tableId } = ref;
        if (!data.length) {
            await q.query('DELETE FROM studio_app_test_fixtures WHERE app_id = $1 AND set_key = $2 AND part = $3 AND table_id = $4', [appId, setKey, part, tableId]);
            return;
        }
        await q.query(
            `INSERT INTO studio_app_test_fixtures (app_id, set_key, part, table_id, data, item_count, created_by, updated_at)
             VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, NOW())
             ON CONFLICT (app_id, set_key, part, table_id) DO UPDATE
                SET data = EXCLUDED.data, item_count = EXCLUDED.item_count, created_by = EXCLUDED.created_by, updated_at = NOW()`,
            [appId, setKey, part, tableId, JSON.stringify(data), data.length, userId],
        );
    }

    /** Remove every part of one set (or every set). */
    async function removeSet(appId: string, setKey?: string): Promise<number> {
        await ready();
        const r = await db.query('DELETE FROM studio_app_test_fixtures WHERE app_id = $1 AND ($2::text IS NULL OR set_key = $2)', [appId, setKey ?? null]);
        return changed(r);
    }

    return { listFixtures, countRows, putPart, putPartsCapped, removeSet };
}

/** The queries of the twin's row and state. */
function makeTwinQueries(db: Queryable, ready: () => Promise<unknown>) {
    // ── The twin ────────────────────────────────────────────────────────────

    async function twinOf(appId: string): Promise<TwinRow | null> {
        await ready();
        const { rows } = await db.query('SELECT * FROM studio_app_twins WHERE app_id = $1', [appId]);
        return rows[0] ? toTwin(rows[0]) : null;
    }

    /**
     * The twin row of app `appId`: a studio_apps row that nobody owns, in the app's organisation,
     * never published, on the app's engine and data database (copied from the app's own row), and
     * its state row. Inserted once; a second call answers the first one's twin. A twin is never
     * made of a twin.
     */
    // stepwise: each statement is idempotent on its own; the second adopts the oldest twin row of the
    // app, so a crash between them leaves a row the next call takes, never a second twin.
    async function createTwin(appId: string, twinId: string, definition: unknown): Promise<TwinRow> {
        await ready();
        await db.query(
            `INSERT INTO studio_apps (id, user_id, organization_id, name, definition, is_published, engine, data_database, twin_of)
             SELECT $1, $2, a.organization_id, a.name, $3::jsonb, FALSE, a.engine, a.data_database, a.id
               FROM studio_apps a
              WHERE a.id = $4 AND a.twin_of IS NULL AND NOT EXISTS (SELECT 1 FROM studio_apps t WHERE t.twin_of = a.id)
             ON CONFLICT (twin_of) WHERE twin_of IS NOT NULL DO NOTHING`,
            [twinId, twinOwnerOf(appId), JSON.stringify(definition ?? {}), appId],
        );
        await db.query(
            `INSERT INTO studio_app_twins (app_id, twin_id)
             SELECT $1, t.id FROM studio_apps t WHERE t.twin_of = $1 ORDER BY t.created_at, t.id LIMIT 1
             ON CONFLICT (app_id) DO NOTHING`,
            [appId],
        );
        const got = await twinOf(appId);
        if (!got) throw new Error('The test copy of this app could not be made.');
        return got;
    }

    /** The twin's own app row as the engine and the executor read it. */
    async function twinApp(appId: string, twinId: string): Promise<TwinApp | null> {
        await ready();
        const { rows } = await db.query(
            'SELECT id, user_id, organization_id, name, definition, engine, data_database FROM studio_apps WHERE id = $1 AND twin_of = $2',
            [twinId, appId],
        );
        const r = rows[0];
        if (!r) return null;
        const def = typeof r.definition === 'string' ? JSON.parse(r.definition) : r.definition;
        return { id: String(r.id), userId: String(r.user_id), organizationId: text(r.organization_id), name: String(r.name ?? ''), definition: def ?? {}, engine: String(r.engine ?? 'sqlite'), dataDatabase: String(r.data_database ?? 'core') };
    }

    /** The engine the app's own data is on ('pg', 'sqlite'), or null when there is no such app. */
    async function engineOf(appId: string): Promise<string | null> {
        await ready();
        const { rows } = await db.query('SELECT engine FROM studio_apps WHERE id = $1', [appId]);
        return rows[0] ? text(rows[0].engine) : null;
    }

    /** The twin follows its app into the organisation the app is in now (a move, a publication to another). */
    async function syncTwinOrg(appId: string): Promise<void> {
        await ready();
        await db.query(
            `UPDATE studio_apps t SET organization_id = a.organization_id FROM studio_apps a
              WHERE a.id = $1 AND t.twin_of = a.id AND t.organization_id IS DISTINCT FROM a.organization_id`,
            [appId],
        );
    }

    /** The twin's tables differ from its seed (a test wrote, or its rows were given): restore before the next test. */
    async function setDirty(appId: string, dirty: boolean): Promise<void> {
        await ready();
        await db.query('UPDATE studio_app_twins SET dirty = $2 WHERE app_id = $1', [appId, dirty]);
    }

    /** The definition the twin holds: the app's draft as the tests read it. */
    async function setTwinDefinition(appId: string, twinId: string, definition: unknown): Promise<void> {
        await ready();
        await db.query('UPDATE studio_apps SET definition = $1::jsonb, updated_at = NOW() WHERE id = $2 AND twin_of = $3', [JSON.stringify(definition ?? {}), twinId, appId]);
    }

    /** What the twin was built from now. */
    async function markTwin(appId: string, patch: { modelHash?: string | null; seedHash?: string | null }): Promise<void> {
        await ready();
        await db.query(
            `UPDATE studio_app_twins SET model_hash = CASE WHEN $2 THEN $3 ELSE model_hash END,
                    seed_hash = CASE WHEN $4 THEN $5 ELSE seed_hash END, used_at = NOW()
              WHERE app_id = $1`,
            [appId, patch.modelHash !== undefined, patch.modelHash ?? null, patch.seedHash !== undefined, patch.seedHash ?? null],
        );
    }

    return { twinOf, createTwin, twinApp, engineOf, syncTwinOrg, setDirty, setTwinDefinition, markTwin };
}

/** The hold of a round on the twin (appStudio/goLive/twinHold.mts), and the twins nobody used for long. */
function makeHoldQueries(db: Queryable, ready: () => Promise<unknown>) {
    /**
     * Hold the twin for one round under `holder`, until `ms` from now; false when another round
     * holds it. The same holder may claim again (after the twin was made anew).
     */
    async function claimTwin(appId: string, ms: number, holder: string | null = null): Promise<boolean> {
        await ready();
        const r = await db.query(
            `UPDATE studio_app_twins SET busy_until = NOW() + ($2 || ' milliseconds')::interval, busy_by = $3, used_at = NOW()
              WHERE app_id = $1 AND (busy_until IS NULL OR busy_until < NOW() OR ($3::text IS NOT NULL AND busy_by = $3))`,
            [appId, String(Math.max(1, Math.round(ms))), holder],
        );
        return changed(r) > 0;
    }

    /** Keep the hold of `holder` for `ms` more; false when the hold is not its own any more. */
    async function renewTwin(appId: string, ms: number, holder: string): Promise<boolean> {
        await ready();
        const r = await db.query(
            `UPDATE studio_app_twins SET busy_until = NOW() + ($2 || ' milliseconds')::interval, used_at = NOW()
              WHERE app_id = $1 AND busy_by = $3 AND busy_until IS NOT NULL`,
            [appId, String(Math.max(1, Math.round(ms))), holder],
        );
        return changed(r) > 0;
    }

    /** Give the twin back; with `holder`, only that round's hold. */
    async function releaseTwin(appId: string, holder: string | null = null): Promise<void> {
        await ready();
        await db.query('UPDATE studio_app_twins SET busy_until = NULL, busy_by = NULL WHERE app_id = $1 AND ($2::text IS NULL OR busy_by = $2)', [appId, holder]);
    }

    /** Twins not used for `days` days and not held now (oldest first). */
    async function idleTwins(days: number, limit = 50): Promise<Array<{ appId: string; twinId: string }>> {
        await ready();
        const { rows } = await db.query(
            `SELECT app_id, twin_id FROM studio_app_twins
              WHERE used_at < NOW() - ($1 || ' days')::interval AND (busy_until IS NULL OR busy_until < NOW())
              ORDER BY used_at LIMIT $2`,
            [String(days), limit],
        );
        return rows.map((r) => ({ appId: String(r.app_id), twinId: String(r.twin_id) }));
    }

    return { claimTwin, renewTwin, releaseTwin, idleTwins };
}

/** A transaction on the database: `fn` runs on one connection, committed when it ends well. */
export type Transaction = <T>(fn: (q: Queryable) => Promise<T>) => Promise<T>;

export function makeTestFixtureStore(db: Queryable, { ready = async () => {}, transaction }: { ready?: () => Promise<unknown>; transaction?: Transaction } = {}) {
    // Without a transaction (a test of one connection): the statements run as they come.
    const tx: Transaction = transaction ?? (async (fn) => fn(db));
    return { ...makeFixtureQueries(db, ready, tx), ...makeTwinQueries(db, ready), ...makeHoldQueries(db, ready) };
}

export type TestFixtureStore = ReturnType<typeof makeTestFixtureStore>;
