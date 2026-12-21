/**
 * Each app stores the active policy IN its own database. An already-open tab or
 * another server replica cannot select yesterday's rules by sending an old model.
 *
 * Postgres takes a shared transaction lock before discovering the policy, and
 * activation takes the exclusive counterpart, including the first activation.
 * The policy row serialises writers of an app with rules. The lock covers empty
 * groups too. Apps without rules and apps in other schemas have independent writes.
 *
 * SQLite invokes the same evaluator inside its IMMEDIATE transaction in the
 * statement process. Only server-chosen column projections are read, without
 * pagination. None of the records or hidden fields are attached to a refusal.
 */
import type { Actor, Change } from './businessRules/review.mts';
import type { Row, Rows } from './businessRules/schema.mts';
import { actorFor } from './businessRules/actor.mts';
import { type Policy, reads } from './businessRules/policy.mts';
import { checkActivation, checkReviewVersion, checkWrite, invalidateSql, ruleRefusal } from './businessRules/state.mts';

type Sqlite = {
    prepare: (sql: string) => {
        get: (...args: string[]) => unknown; all: () => unknown[]; run: (...args: string[]) => unknown;
    };
    transaction: <T>(run: () => T) => { immediate: () => T };
};
type Pg = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };
type SqliteReader = { prepare: (sql: string) => { get: () => unknown; all: () => unknown[] } };

const CREATE = 'CREATE TABLE IF NOT EXISTS "_bf_business_rules" (id INTEGER PRIMARY KEY, policy TEXT NOT NULL)';
const READ = 'SELECT policy FROM "_bf_business_rules" WHERE id = 1';
const STORE = ' ON CONFLICT(id) DO UPDATE SET policy = excluded.policy';
const PG_EXCLUSIVE = "SELECT pg_advisory_xact_lock(hashtext('studio/businessRules'), hashtext($1))";
const PG_SHARED = "SELECT pg_advisory_xact_lock_shared(hashtext('studio/businessRules'), hashtext($1))";
const SUBMISSIONS = 'CREATE TABLE IF NOT EXISTS "_bf_submissions" (key TEXT PRIMARY KEY NOT NULL)';
const CLAIM = 'INSERT INTO "_bf_submissions" (key) VALUES (?) ON CONFLICT(key) DO NOTHING RETURNING key';

/** An armed trigger reads a row around its write. A subsequent status reset
 * in this transaction must be reflected in the "after" image. Refresh only
 * those read-only queries, never a "before" image or another statement. */
export type Captures<T> = { tableId: string; refresh: () => T }[];
export function captureAfter<T>(captures: Captures<T> | undefined, tableId: unknown, refresh: () => T) {
    if (captures && typeof tableId === 'string') captures.push({ tableId, refresh });
}

function adjusted<T>(captures: Captures<T>, changes: Change[]) {
    const tables = new Set(changes.map(c => c.rule.tableId));
    return captures.filter(read => tables.has(read.tableId));
}

function assertFirstSubmission(claimed: unknown) {
    if (!claimed) throw Object.assign(Error('This submission was already saved.'), { code: 'transaction_duplicate', status: 409, safe: true });
}

function decode(row: unknown): Policy | undefined {
    if (!row) return;
    const policy = JSON.parse((row as { policy: string }).policy) as Policy;
    if (!Array.isArray(policy.rules) || !policy.tables) throw Error('Could not read the business rules.');
    return policy;
}

function readSqlite(db: SqliteReader, policy: Policy, before: boolean) {
    const rows: Rows = {};
    for (const { id, sql } of reads(policy, before)) rows[id] = db.prepare(sql).all() as Row[];
    return rows;
}

/** A status reset may also change a stored, computed amount. Re-read after the reset.
 * A second, cascading decision would need another review transaction. */
function checkSettled(policy: Policy, rows: Rows, proposed: Rows) {
    if (checkWrite(policy, rows, proposed, {}).length) throw ruleRefusal('This change affects another approval. Review the dependent records first.');
}

function sqlitePolicy(db: SqliteReader) {
    const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='_bf_business_rules'").get();
    return exists ? decode(db.prepare(READ).get()) : undefined;
}

export function beforeSqlitePlan(db: SqliteReader, next: Policy) {
    const previous = sqlitePolicy(db);
    if (previous?.version === next.version) return readSqlite(db, previous, true);
}

function finishSqlite(db: Sqlite, policy: Policy, before: Rows, actor: Actor) {
    const rows = readSqlite(db, policy, false);
    const changes = checkWrite(policy, rows, before, actor);
    for (const change of changes) {
        const { sql, values } = invalidateSql(policy, change, 'sqlite');
        db.prepare(sql).run(...values);
    }
    if (changes.length) checkSettled(policy, readSqlite(db, policy, false), rows);
    return changes;
}

export function installSqlite(db: Sqlite, policy: Policy, before?: Rows) {
    db.prepare(CREATE).run();
    const previous = decode(db.prepare(READ).get());
    if (before) finishSqlite(db, policy, before, {});
    checkActivation(policy, previous, readSqlite(db, policy, false));
    db.prepare('INSERT INTO "_bf_business_rules" VALUES (1, ?)' + STORE).run(JSON.stringify(policy));
}

export function enforceSqlite<T>(db: Sqlite, actor: Actor, write: (captures?: Captures<void>) => T): T {
    return db.transaction(() => {
        if (actor.operation) {
            db.prepare(SUBMISSIONS).run();
            assertFirstSubmission(db.prepare(CLAIM).get(actor.operation));
        }
        const policy = sqlitePolicy(db);
        checkReviewVersion(policy, actor);
        if (!policy || !policy.rules.length) return write();
        const before = readSqlite(db, policy, true);
        const captures: Captures<void> = [];
        const result = write(captures);
        const changes = finishSqlite(db, policy, before, actor);
        for (const read of adjusted(captures, changes)) read.refresh();
        return result;
    }).immediate();
}

async function readPg(client: Pg, policy: Policy, before: boolean, schema?: string) {
    const rows: Rows = {};
    for (const { id, sql } of reads(policy, before, schema)) rows[id] = (await client.query(sql)).rows as Row[];
    return rows;
}

/** Take this before migration DDL to keep lock ordering identical to normal writes. */
export async function beginPolicyChange(client: Pg, appId: string) {
    await client.query(PG_EXCLUSIVE, [appId]);
}

async function pgPolicy(client: Pg) {
    const exists = await client.query("SELECT to_regclass('_bf_business_rules') AS installed");
    return exists.rows[0]?.installed ? decode((await client.query(READ + ' FOR UPDATE')).rows[0]) : undefined;
}

export async function beforePgPlan(client: Pg, appId: string, next: Policy) {
    await beginPolicyChange(client, appId);
    const previous = await pgPolicy(client);
    if (previous?.version === next.version) return readPg(client, previous, true);
}

async function finishPg(client: Pg, policy: Policy, before: Rows, actor: Actor, schema?: string) {
    const rows = await readPg(client, policy, false, schema);
    const changes = checkWrite(policy, rows, before, actor);
    for (const change of changes) {
        const { sql, values } = invalidateSql(policy, change, 'pg', schema);
        await client.query(sql, values);
    }
    if (changes.length) checkSettled(policy, await readPg(client, policy, false, schema), rows);
    return changes;
}

/** Restore points are filled on the app transaction, after the migration's DDL.
 * The exclusive app lock acquired before the row guard is still held here. */
export async function checkPgRestore<T>(client: Pg, policy: Policy, schema: string, restore: () => Promise<T>) {
    const before = await readPg(client, policy, true, schema);
    const result = await restore();
    await finishPg(client, policy, before, {}, schema);
    return result;
}

export async function installPg(client: Pg, policy: Policy, carried = false, before?: Rows) {
    await client.query(CREATE);
    const previous = decode((await client.query(READ + ' FOR UPDATE')).rows[0]);
    if (before) await finishPg(client, policy, before, {});
    checkActivation(policy, previous ?? (carried ? policy : undefined), await readPg(client, policy, false));
    await client.query('INSERT INTO "_bf_business_rules" VALUES (1, $1)' + STORE, [JSON.stringify(policy)]);
}

/** On an engine move, copy replay protection alongside the protected records.
 * The old file is read-only and the new schema is still in the move transaction. */
export async function carrySubmissions(client: Pg, db: { prepare: (sql: string) => {
    get: () => unknown; iterate: () => Iterable<Record<string, unknown>>;
} }) {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='_bf_submissions'").get()) return;
    await client.query(SUBMISSIONS);
    const keys: string[] = [];
    const flush = () => client.query('INSERT INTO "_bf_submissions" (key) SELECT unnest($1::text[]) ON CONFLICT DO NOTHING', [keys.splice(0)]);
    for (const row of db.prepare('SELECT key FROM "_bf_submissions"').iterate()) {
        if (typeof row.key !== 'string' || row.key.length !== 64) throw Error('A saved submission reference is invalid.');
        keys.push(row.key);
        if (keys.length >= 1000) await flush();
    }
    if (keys.length) await flush();
}

export async function enforcePg<T>(client: Pg, appId: string, write: (captures?: Captures<Promise<void>>) => Promise<T>): Promise<T> {
    const actor = actorFor(appId);
    // Serialize first-use DDL. Claim and changes share a commit, so a failed submission remains retryable.
    await client.query(actor.operation ? PG_EXCLUSIVE : PG_SHARED, [appId]);
    if (actor.operation) {
        await client.query(SUBMISSIONS);
        assertFirstSubmission((await client.query(CLAIM.replace('?', '$1'), [actor.operation])).rows[0]);
    }
    // A separate READ COMMITTED statement sees an activation that completed while this request waited.
    const policy = await pgPolicy(client);
    checkReviewVersion(policy, actor);
    if (!policy?.rules.length) return write();
    const before = await readPg(client, policy, true);
    const captures: Captures<Promise<void>> = [];
    const result = await write(captures);
    const changes = await finishPg(client, policy, before, actor);
    for (const read of adjusted(captures, changes)) await read.refresh();
    return result;
}
