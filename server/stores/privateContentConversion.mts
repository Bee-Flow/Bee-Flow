/**
 * Brings a person's private chat messages (conversation_messages of their own agent and direct conversations, not
 * those shared into a project) under the key their tier asks for. Three kinds of rows are left over from before:
 *
 *   in clear            a member who belongs to the organisation through a group only was written unencrypted
 *                       (the policy was read from the account's own, empty, organisation)
 *   the previous tier   after a switch between `managed` (the escrowed key) and `zk` (the key in the session) the
 *                       rows are under the other one
 *   the connector key   rows written in the Nextcloud embed under the key the server derived from its master key
 *
 * Reads keep working while rows wait (stores/agent/messageCrypto.js opens the older keys during the transition); this
 * moves them, so the older keys can go.
 *
 * WHEN: on `managed` the target key is the escrowed one, which the server opens on its own, so a boot job does it for
 * the members that can have such rows (migrations/private-message-keys-2026-12.js). On `zk` the target is the key in
 * the member's session, so it runs at their next sign-in (auth/opaqueAccount.mts afterKeyInSession), best effort and
 * in the background, a capped number of rows per sign-in. A row that no key at hand opens (sealed under a session key
 * the boot job cannot have) waits for the next run that has it.
 *
 * SAFE TO RERUN: batched by id with the cursor kept per person (stores/cryptoConversionMarks.mts); every UPDATE is
 * compare-and-set on the old value, so a live write in between wins and the row is looked at again next time; a row
 * already under the target key is left alone; a value with a key id is a project key's and never touched. A changed
 * tier or target key starts the person over. Nothing is ever written in clear.
 *
 * Progress: the rows still to go are reported to security/conversionProgress.mts (`private_messages`).
 */

import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import { envInt } from '../utils/envNumber.mts';
import { getMark, saveMark, type ConversionMark } from './cryptoConversionMarks.mts';

const nodeRequire = createRequire(import.meta.url);

type Row = Record<string, unknown>;
interface Db {
    getAll: (sql: string, params?: unknown[]) => Promise<Row[]>;
    getOne: (sql: string, params?: unknown[]) => Promise<Row | null>;
    run: (sql: string, params?: unknown[]) => Promise<{ rowCount?: number | null } | undefined>;
}
interface Envelope {
    isEnvelope: (v: unknown) => boolean;
    openEnvelope: (v: unknown, key: Buffer, aad: string) => string;
    encryptField: (v: string, o: { key: Buffer; aad: string; encrypt: boolean }) => string;
}
interface MessageCrypto {
    conversationKey: (dek: Buffer, conversationId: string) => Buffer;
    messageAad: (conversationId: string, type: string, field: string) => string;
    effectiveOrgId: (userId: string) => Promise<string | null>;
}
interface Policy { enabled: boolean; tier: string }
interface PolicyModule {
    SURFACES: Record<string, string>;
    resolvePolicy: (orgId: string | null) => Promise<Policy>;
    shouldEncrypt: (policy: Policy, surface: string) => boolean;
}

const db = (): Db => nodeRequire('../db.js') as Db;
const envelope = (): Envelope => nodeRequire('./lib/fieldEnvelope.js') as Envelope;
const messageCrypto = (): MessageCrypto => nodeRequire('./agent/messageCrypto.js') as MessageCrypto;
const policies = (): PolicyModule => nodeRequire('./encryptionPolicy.js') as PolicyModule;
const log = (): { warn: (...a: unknown[]) => void; info: (...a: unknown[]) => void } => nodeRequire('../telemetry/log.js');

export const JOB = 'private_messages';
const BATCH = 200;

export interface ConversionResult {
    /** Rows moved from an older key to the target key. */
    converted: number;
    /** Rows that were in clear and are sealed now. */
    sealed: number;
    /** Rows no key at hand opens: they wait for a run that has theirs. */
    waiting: number;
    /** Rows a write failed for (or changed under us). */
    failed: number;
    done: boolean;
    /** Why nothing was done: no encryption, no target key, or done before. */
    skipped?: 'not_encrypted' | 'no_key' | 'done';
}

interface Keys { target: Buffer; older: Buffer[]; tier: string; sealMessages: boolean; sealMeta: boolean }

function keyBuffer(value: Buffer | string | null | undefined): Buffer | null {
    if (!value) return null;
    const buf = Buffer.isBuffer(value) ? Buffer.from(value) : Buffer.from(value, 'base64');
    return buf.length === 32 ? buf : null;
}

/** A keyed fingerprint of the target key, so a mark can tell it changed without holding the key. */
function keyMarkOf(key: Buffer): string {
    return createHmac('sha256', key).update('beeflow:conversion-mark:v1').digest('hex').slice(0, 32);
}

/**
 * The target key and the older keys to try, for the tier the person's organisation is on now. Null when the
 * organisation does not encrypt messages, or (zero-knowledge) no session key was given.
 */
async function keysFor(userId: string, sessionKey: Buffer | null): Promise<Keys | 'not_encrypted' | 'no_key'> {
    const orgId = await messageCrypto().effectiveOrgId(userId);
    const { SURFACES, resolvePolicy, shouldEncrypt } = policies();
    const policy = await resolvePolicy(orgId);
    const sealMessages = shouldEncrypt(policy, SURFACES.MESSAGES);
    const sealMeta = shouldEncrypt(policy, SURFACES.MESSAGE_META);
    if (!policy.enabled || (!sealMessages && !sealMeta) || (policy.tier !== 'managed' && policy.tier !== 'zk')) return 'not_encrypted';
    const { getOrCreateUserDek } = nodeRequire('../auth/orgEscrow.js') as { getOrCreateUserDek: (u: string, o?: string | null) => Promise<Buffer | null> };
    const { connectorDerivedKeyFor } = nodeRequire('../auth/connectorLegacyKey.mts') as { connectorDerivedKeyFor: (u: string) => Promise<Buffer | null> };
    const escrowed = keyBuffer(await getOrCreateUserDek(userId, orgId));
    const target = policy.tier === 'managed' ? escrowed : sessionKey;
    if (!target) return 'no_key';
    const candidates = [policy.tier === 'managed' ? sessionKey : escrowed, await connectorDerivedKeyFor(userId)];
    // Own copies: the caller zeroes what it handed in, and this run zeroes these when it is done.
    const older = candidates.filter((k): k is Buffer => !!k && k.length === 32 && !k.equals(target)).map((k) => Buffer.from(k));
    return { target: Buffer.from(target), older, tier: policy.tier, sealMessages, sealMeta };
}

type Outcome = { next: string } | { waiting: true } | null;

/** What to do with one stored value: null leaves it, `next` replaces it, `waiting` counts it as not yet openable. */
function convertValue(value: unknown, keys: Keys, conversationId: string, aad: string, sealPlain: boolean): Outcome {
    if (value === null || value === undefined) return null;
    const env = envelope();
    const convKey = (key: Buffer): Buffer => messageCrypto().conversationKey(key, conversationId);
    if (!env.isEnvelope(value)) {
        return sealPlain ? { next: env.encryptField(String(value), { key: convKey(keys.target), aad, encrypt: true }) } : null;
    }
    const parsed = (typeof value === 'string' ? JSON.parse(value) : value) as { kid?: unknown };
    // A value that names a key id is a shared scope's (a project's ring); never ours to move.
    if (typeof parsed.kid === 'string' && parsed.kid) return null;
    try {
        env.openEnvelope(value, convKey(keys.target), aad);
        return null;
    } catch {
        // Not under the target key: try the older ones below.
    }
    for (const key of keys.older) {
        try {
            const plain = env.openEnvelope(value, convKey(key), aad);
            return { next: env.encryptField(plain, { key: convKey(keys.target), aad, encrypt: true }) };
        } catch {
            // The next key.
        }
    }
    return { waiting: true };
}

function pageOf(userId: string, cursor: string, limit: number): Promise<Row[]> {
    return db().getAll(`
        SELECT m.id, m.conversation_id, m.conversation_type, m.content, m.meta_json
        FROM conversation_messages m
        LEFT JOIN agent_conversations  ac ON ac.id = m.conversation_id
        LEFT JOIN direct_conversations dc ON dc.id = m.conversation_id
        WHERE COALESCE(ac.user_id, dc.user_id) = $1
          AND COALESCE(ac.crypto_scope, dc.crypto_scope, '') <> 'project'
          AND m.id > $2
        ORDER BY m.id ASC LIMIT $3
    `, [userId, cursor, limit]);
}

/** Convert one row; returns what happened to it. */
async function convertRow(row: Row, keys: Keys, out: ConversionResult): Promise<void> {
    const conversationId = String(row.conversation_id);
    const type = String(row.conversation_type || 'agent');
    const { messageAad } = messageCrypto();
    const sets: string[] = [];
    const where: string[] = [];
    const params: unknown[] = [];
    let moved = false;
    for (const [column, field, seal] of [['content', 'content', keys.sealMessages], ['meta_json', 'meta', keys.sealMeta]] as const) {
        const value = row[column];
        const outcome = convertValue(value, keys, conversationId, messageAad(conversationId, type, field), seal);
        if (!outcome) continue;
        if ('waiting' in outcome) { out.waiting += 1; return; }
        if (envelope().isEnvelope(value)) moved = true;
        params.push(outcome.next); sets.push(`${column} = $${params.length}`);
        params.push(value); where.push(`${column} IS NOT DISTINCT FROM $${params.length}`);
    }
    if (sets.length === 0) return;
    params.push(row.id);
    const res = await db().run(`UPDATE conversation_messages SET ${sets.join(', ')} WHERE id = $${params.length} AND ${where.join(' AND ')}`, params);
    if (res && res.rowCount === 0) { out.failed += 1; return; }
    if (moved) out.converted += 1;
    else out.sealed += 1;
}

/** Where this person's conversion goes on: the stored mark when it is for the same tier and key, else a new one; null when it is done. */
async function resumeMark(userId: string, keys: Keys): Promise<ConversionMark | null> {
    const keyMark = keyMarkOf(keys.target);
    const before = await getMark(JOB, userId);
    const same = before?.tier === keys.tier && before.keyMark === keyMark;
    if (same && before.done) return null;
    return same ? before : { tier: keys.tier, keyMark, cursor: '', done: false, waiting: 0 };
}

/** Convert one page; a row that fails is counted and logged, the rest go on. */
async function convertBatch(rows: Row[], keys: Keys, out: ConversionResult): Promise<void> {
    for (const row of rows) {
        try {
            await convertRow(row, keys, out);
        } catch (err) {
            out.failed += 1;
            log().warn(`[PrivateContentConversion] message ${String(row.id)} not converted: ${(err as Error).message}`);
        }
    }
}

/** The end of a sweep: done when nothing was left behind in it; otherwise the next run sweeps again. */
function endSweep(mark: ConversionMark, out: ConversionResult): void {
    mark.done = mark.waiting === 0;
    mark.cursor = '';
    mark.waiting = 0;
    out.done = mark.done;
}

/**
 * Move one person's private messages to the key their tier asks for, at most `maxRows` rows (0: all). `sessionKey`:
 * the key their session holds (zero-knowledge needs it; on managed it opens rows from a zero-knowledge period).
 * Resumes where the last run stopped.
 */
export async function convertPrivateMessages(userId: string, { sessionKey = null, maxRows = 0 }: { sessionKey?: Buffer | string | null; maxRows?: number } = {}): Promise<ConversionResult> {
    const out: ConversionResult = { converted: 0, sealed: 0, waiting: 0, failed: 0, done: false };
    const session = keyBuffer(sessionKey);
    const keys = await keysFor(userId, session);
    session?.fill(0);
    if (keys === 'not_encrypted' || keys === 'no_key') return { ...out, skipped: keys };
    try {
        const mark = await resumeMark(userId, keys);
        if (!mark) return { ...out, done: true, skipped: 'done' };
        let seen = 0;
        let counted = 0;
        for (;;) {
            const limit = maxRows > 0 ? Math.min(BATCH, maxRows - seen) : BATCH;
            if (limit <= 0) break;
            const rows = await pageOf(userId, mark.cursor, limit);
            await convertBatch(rows, keys, out);
            seen += rows.length;
            if (rows.length > 0) mark.cursor = String(rows[rows.length - 1]?.id);
            // What this batch left behind (not openable, or changed under us) is looked at again in the next sweep.
            mark.waiting += out.waiting + out.failed - counted;
            counted = out.waiting + out.failed;
            if (rows.length < limit) {
                endSweep(mark, out);
                break;
            }
            await saveMark(JOB, userId, mark);
        }
        await saveMark(JOB, userId, mark);
        return out;
    } finally {
        keys.target.fill(0);
        for (const key of keys.older) key.fill(0);
    }
}

/**
 * How many private messages may still have to be converted: those of people in an encrypting organisation (their own,
 * or one a group grants) whose conversion is not done for the tier their organisation is on now. An upper bound: a
 * row already under the right key counts until its owner's sweep has passed it.
 */
export async function remainingPrivateMessages(): Promise<number> {
    const row = await db().getOne(`
        SELECT COUNT(*)::int AS n
        FROM conversation_messages m
        LEFT JOIN agent_conversations  ac ON ac.id = m.conversation_id
        LEFT JOIN direct_conversations dc ON dc.id = m.conversation_id
        JOIN users u ON u.id = COALESCE(ac.user_id, dc.user_id)
        LEFT JOIN organizations o ON o.id = u."organizationId"
        LEFT JOIN crypto_conversion_marks k ON k.job = $1 AND k.subject = u.id
        WHERE COALESCE(ac.crypto_scope, dc.crypto_scope, '') <> 'project'
          AND NOT (COALESCE(k.done, FALSE) AND k.tier = COALESCE(o.encryption_tier, k.tier))
          AND (o.encryption_tier IN ('managed', 'zk')
               OR (COALESCE(u."organizationId", '') = '' AND EXISTS (
                   SELECT 1 FROM groups g JOIN organizations go ON go.id = g."organizationId"
                    WHERE go.encryption_tier IN ('managed', 'zk') AND u.groups LIKE '%"' || g.id || '"%')))
    `, [JOB]);
    return Number(row?.n) || 0;
}

let lastReportAt = 0;
const REPORT_EVERY_MS = 10 * 60_000;

/** Count what is left and report it (security/conversionProgress.mts); at most every ten minutes unless `force`. */
export async function reportPrivateMessagesRemaining({ force = false, now = Date.now() }: { force?: boolean; now?: number } = {}): Promise<number | null> {
    if (!force && now - lastReportAt < REPORT_EVERY_MS) return null;
    lastReportAt = now;
    const n = await remainingPrivateMessages();
    const { reportRemaining } = await import('../security/conversionProgress.mts');
    await reportRemaining('private_messages', n, new Date(now));
    return n;
}

/** The rows a sign-in converts at most (CRYPTO_CONVERSION_SIGNIN_ROWS, default 2000, 0 = all). */
export function signInRowCap(): number {
    return envInt('CRYPTO_CONVERSION_SIGNIN_ROWS', 2000, { min: 0 });
}

/**
 * At sign-in, with the key in the session: convert this person's messages in the background (the sign-in never waits
 * for it and never fails on it). Returns the run, for a test to await.
 */
export function convertAtSignIn(session: { user?: { id?: unknown } | null; encryptionKey?: string | null } | null | undefined): Promise<ConversionResult | null> {
    const userId = session?.user?.id;
    const dek = session?.encryptionKey;
    if (typeof userId !== 'string' || !userId || typeof dek !== 'string' || !dek) return Promise.resolve(null);
    const key = keyBuffer(dek);
    return (async () => {
        try {
            const result = await convertPrivateMessages(userId, { sessionKey: key, maxRows: signInRowCap() });
            if (result.converted || result.sealed || result.done) await reportPrivateMessagesRemaining();
            return result;
        } catch (err) {
            log().warn(`[PrivateContentConversion] sign-in conversion for ${userId} stopped: ${(err as Error).message}`);
            return null;
        } finally {
            key?.fill(0);
        }
    })();
}
