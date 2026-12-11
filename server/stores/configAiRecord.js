// @typecheck strict
/**
 * The `ai` config record and its secrets (stores/aiConfigSecrets.mts). The
 * record keeps a reference per secret; the values live in sealed config rows
 * of their own. Resolved on read, moved out on write, in one transaction with
 * the record. configStore builds this with its own database and sealing
 * helpers, so this module requires nothing of configStore.
 */

/** @typedef {{ query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> }} TxClient */

/**
 * @typedef AiRecordDeps
 * @property {(sql: string, params?: unknown[]) => Promise<any[]>} getAll
 * @property {(sql: string, params?: unknown[]) => Promise<any>} getOne
 * @property {<T>(fn: (client: TxClient) => Promise<T>) => Promise<T>} withTransaction
 * @property {(envelope: any) => string | null} decryptValue
 * @property {(ref: string, value: string) => string} seal  the stored form of a secret row's value
 * @property {(keys: string[]) => void} afterWrite  drop the caches of the keys written
 * @property {() => Promise<unknown>} initDB
 */

const aiSecrets = () => require('./aiConfigSecrets.mts');

/**
 * Parse a config row's value the way getConfig does.
 * @param {unknown} raw
 */
function parseValue(raw) {
    try { return JSON.parse(String(raw)); } catch (_) { return raw; }
}

/** @param {AiRecordDeps} deps */
function createAiRecord(deps) {
    /**
     * A stored secret row's value, the way getSecret reads it.
     * @param {string | null | undefined} raw
     * @returns {string | null}
     */
    function decodeSecret(raw) {
        if (!raw) return null;
        const parsed = parseValue(raw);
        if (parsed && typeof parsed === 'object' && /** @type {{ _encrypted?: unknown }} */ (parsed)._encrypted === 'config-v1') {
            return deps.decryptValue(parsed);
        }
        return typeof parsed === 'string' ? parsed : raw;
    }

    /**
     * @param {Array<{ key: string, value: string }>} rows
     * @returns {Map<string, string | null>}
     */
    const secretMap = (rows) => new Map(rows.map(({ key, value }) => [key, decodeSecret(value)]));

    /** @param {string} key */
    const isAi = (key) => key === aiSecrets().AI_CONFIG_KEY;

    /**
     * The `ai` record with its references filled in, straight from the rows.
     * @param {unknown} stored
     */
    async function resolve(stored) {
        const refs = aiSecrets().refsIn(stored);
        if (refs.length === 0) return stored;
        const rows = await deps.getAll('SELECT key, value FROM config WHERE key = ANY($1::text[])', [refs]);
        return aiSecrets().resolveRefs(stored, secretMap(rows));
    }

    /**
     * Inside a transaction: write the sealed rows `next` needs, remove the rows
     * of its own that `previous` had and `next` lacks, and answer the record to
     * store.
     * @param {TxClient} client
     * @param {unknown} next
     * @param {unknown} previous
     * @returns {Promise<{ stored: unknown, touched: string[] }>}
     */
    async function sealWithin(client, next, previous) {
        const s = aiSecrets();
        const { rows } = await client.query(
            `SELECT key, value FROM config WHERE key LIKE '${s.OWN_REF_PREFIX}%' OR key = ANY($1::text[])`, [s.refsIn(next)]);
        const current = secretMap(rows);
        const { stored, writes } = s.planSeal(next, (ref) => current.get(ref) ?? null);
        for (const [ref, value] of writes) {
            await client.query(
                `INSERT INTO config (key, value, updated_at) VALUES ($1, $2, NOW())
                 ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
                [ref, deps.seal(ref, value)]);
        }
        const orphans = s.orphanedRefs(previous, stored);
        if (orphans.length > 0) await client.query('DELETE FROM config WHERE key = ANY($1::text[])', [orphans]);
        return { stored, touched: [...writes.keys(), ...orphans] };
    }

    /**
     * setConfig for the `ai` record: its secrets go to their sealed rows, in
     * one transaction with the record, serialised with every other writer.
     * @param {unknown} value
     */
    async function set(value) {
        const name = aiSecrets().AI_CONFIG_KEY;
        const touched = await deps.withTransaction(async (client) => {
            await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [name]);
            const row = await client.query('SELECT value FROM config WHERE key = $1', [name]);
            const previous = row.rows.length ? parseValue(row.rows[0].value) : null;
            const { stored, touched: secrets } = await sealWithin(client, value, previous);
            await client.query(
                `INSERT INTO config (key, value, updated_at) VALUES ($1, $2, NOW())
                 ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
                [name, JSON.stringify(stored)]);
            return secrets;
        });
        deps.afterWrite([name, ...touched]);
        return true;
    }

    /**
     * Move secrets the stored `ai` record still holds inline into their sealed
     * rows (the boot migration ai-provider-keys-sealed-2026-12).
     * @returns {Promise<{ sealed: boolean }>}
     */
    async function sealInline() {
        await deps.initDB();
        const row = await deps.getOne('SELECT value FROM config WHERE key = $1', [aiSecrets().AI_CONFIG_KEY]);
        const raw = row ? parseValue(row.value) : null;
        if (!aiSecrets().hasInlineSecrets(raw)) return { sealed: false };
        await set(raw);
        return { sealed: true };
    }

    return { isAi, resolve, sealWithin, set, sealInline };
}

module.exports = { createAiRecord };
