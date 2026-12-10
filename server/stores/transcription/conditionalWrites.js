// @typecheck strict
/**
 * The writes of a note that depend on what is stored now: the windowed merge of the three artifact columns
 * (./artifactWindow.js), the AI title that only lands while the placeholder is still there, and the topic tags that
 * only fill an empty list. Those columns are sealed, so the decision cannot be a CASE in SQL any more: the row is read
 * FOR UPDATE inside the caller's transaction, opened, decided on here, and the caller writes the result in the same
 * transaction. Another writer waits for the lock, so nothing it writes lands between this read and that write.
 *
 * stores/transcriptCrypto.js sits in the server's big import cycle, so it is handed in (see ./writes.js).
 */

const { DB_CLOCK_ISO, ROW_UNSTAMPED_ISO, mergeArtifacts } = require('./artifactWindow');
const { parseJsonArray, toArray } = require('./jsonArrays');

/** The caller's key and the column, per artifact. */
const ARTIFACTS = /** @type {const} */ ([['actionItems', 'action_items'], ['decisions', 'decisions'], ['questions', 'questions']]);

/**
 * @typedef {{
 *   actionItems?: unknown, decisions?: unknown, questions?: unknown, artifactsSince?: unknown,
 *   titleIfUnchanged?: { title: unknown, expected: unknown }, tags?: unknown, tagsIfEmpty?: unknown,
 * }} ConditionalUpdates
 * @typedef {{ actionItems?: unknown[], decisions?: unknown[], questions?: unknown[], tags?: unknown[] }} Landed
 * @typedef {{ query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, any>[], rowCount: number | null }> }} TxClient
 */

/**
 * Does this update need the locking read?
 * @param {ConditionalUpdates} updates
 */
function needsLockedRead(updates) {
    return writesArtifacts(updates) || updates.titleIfUnchanged !== undefined
        || updates.tagsIfEmpty !== undefined || updates.tags !== undefined;
}

/** @param {ConditionalUpdates} updates */
function writesArtifacts(updates) {
    return ARTIFACTS.some(([key]) => updates[key] !== undefined);
}

/**
 * Lock the row and decide the conditional writes.
 *
 * @param {TxClient} client  inside a transaction
 * @param {{ id: string, userId: string, onlyWhileProcessing?: boolean, transcriptCrypto: any, cryptoCtx: any, updates: ConditionalUpdates }} input
 * @returns {Promise<null | { sets: Array<[string, unknown]>, landed: Landed }>}  null when the row is not there (or not
 *   processing, with onlyWhileProcessing); `sets`: column and stored value; `landed`: what the columns hold after the write
 */
async function lockedConditionalWrites(client, { id, userId, onlyWhileProcessing = false, transcriptCrypto, cryptoCtx, updates }) {
    const { rows } = await client.query(
        `SELECT id, title, tags, action_items, decisions, questions, ${DB_CLOCK_ISO} AS now_iso, ${ROW_UNSTAMPED_ISO} AS unstamped
           FROM transcriptions WHERE id = $1 AND user_id = $2${onlyWhileProcessing ? ` AND status = 'processing'` : ''}
          FOR UPDATE`,
        [id, userId]);
    const raw = rows[0];
    if (!raw) return null;
    // Throws on a column that will not open: writing a merge of nothing over it would lose it.
    const current = transcriptCrypto.decryptRow(raw, cryptoCtx);
    /** @param {string} col @param {string} value */
    const seal = (col, value) => transcriptCrypto.encryptRow(id, { [col]: value }, cryptoCtx)[col];
    /** @type {Array<[string, unknown]>} */
    const sets = [];
    /** @type {Landed} */
    const landed = {};

    if (writesArtifacts(updates)) {
        const since = typeof updates.artifactsSince === 'string' && updates.artifactsSince ? updates.artifactsSince : null;
        const clock = { since, now: String(raw.now_iso), unstamped: String(raw.unstamped) };
        for (const [key, col] of ARTIFACTS) {
            const stored = parseJsonArray(current[col]);
            if (updates[key] === undefined) {
                landed[key] = stored;
                continue;
            }
            const merged = mergeArtifacts(stored, toArray(updates[key]), clock);
            landed[key] = merged;
            sets.push([col, seal(col, JSON.stringify(merged))]);
            if (col === 'action_items') {
                const counts = transcriptCrypto.actionCounts(merged);
                sets.push(['action_items_total', counts.total], ['action_items_open', counts.open]);
            }
        }
    }
    // The AI title lands minutes after the row was created, by which time the user may have renamed it: write it
    // only while the column still holds the placeholder.
    const titleCheck = updates.titleIfUnchanged;
    if (titleCheck !== undefined && current.title === titleCheck.expected) {
        sets.push(['title', seal('title', String(titleCheck.title))]);
    }
    let tags = parseJsonArray(current.tags);
    if (updates.tags !== undefined) {
        tags = toArray(updates.tags);
    } else if (updates.tagsIfEmpty !== undefined && tags.length === 0) {
        // Auto-generated topic tags never clobber tags a user typed.
        tags = toArray(updates.tagsIfEmpty);
        sets.push(['tags', seal('tags', JSON.stringify(tags))]);
    }
    landed.tags = tags;
    return { sets, landed };
}

module.exports = { lockedConditionalWrites, needsLockedRead, writesArtifacts };
