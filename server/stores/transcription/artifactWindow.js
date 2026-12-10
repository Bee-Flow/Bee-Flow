// @typecheck strict
/**
 * The three artifact columns (action_items / decisions / questions) of a
 * regeneration: the database clock and the windowed merge updateTranscription
 * writes them with. The columns are sealed, so the merge runs here, in the
 * application, on the row writes.js read FOR UPDATE in the same transaction:
 * no other writer gets between the read and the write.
 */

/**
 * ── THE WINDOW OF A REGENERATION (M4) ────────────────────────────────
 *
 * "Regenerate" reads the note, then talks for minutes with a model and only then
 * writes. The merge in core/meetingNotes/actionItems.js protects what a person has
 * written down — but only rows that were in that SNAPSHOT. Whoever in the meantime
 * records a line as a decision in the transcript tab (the "Regenerate" banner sits
 * above that tab) writes in precisely that window: for the merge that row is
 * invisible, and the landing update wipes it. No notice, no undo — and the response
 * then neatly shows the reality in which the row has just disappeared. The same
 * goes for an existing item that someone CHECKS OFF or retypes in that window: the
 * merge ran against a snapshot from before that tick.
 *
 * The answer to that does NOT belong in the route: it knows nothing about what
 * happened after its read. It belongs in the write action, on the column's current
 * state read under a row lock (the columns are sealed, and SQL cannot walk an
 * envelope). The rule is: replace only what
 * was already there before the starting point of the run; whatever came into
 * existence or CHANGED after it stays.
 *
 * ── ONE CLOCK ────────────────────────────────────────────────────────
 * Both the starting point (`readAt`, passed in by getTranscription) and the
 * `createdAt`/`touchedAt` of each artifact row come from `NOW()` of THIS database
 * (selected in the locking read, so it is the transaction's own moment).
 * Node's clock does not come into it, nor does the client's: two clocks that
 * differ by milliseconds would decide the wrong way precisely at the edges of this
 * window. Hence one fixed, lexicographically comparable format instead of a cast
 * that might fall over on an odd value.
 *
 * IN MICROSECONDS, NOT IN MILLISECONDS. Postgres's `NOW()` runs in microseconds,
 * and this format dropped three digits (it was identical to JS' toISOString). Two
 * transactions in the same millisecond then got the same stamp, and `>` makes equal
 * into "before the run": a tick that landed in the same millisecond as the read of
 * "Regenerate" was silently overwritten. With the full clock, equal now practically
 * only means: the same transaction (NOW() is the start of it).
 * Stamps from before this line still carry three digits ("…12.345Z"). Against a new
 * one that only compares differently if the time falls in the same millisecond, and
 * an old stamp and a new read are at least one deploy apart.
 *
 * NO OPTIMISTIC LOCK. A version check would refuse the whole write action because
 * something somewhere changed; that turns a successful run of minutes into an error
 * message. A timestamp per row says exactly enough.
 */
const DB_CLOCK_ISO = `to_char(NOW() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
// The stamp for a row that is already in the column but does not carry one yet:
// written before this line existed, by the bare UPDATE of /reprocess, or by the
// INSERT of an auto-import. Same clock, same format.
//
// IT WAS `updated_at` HERE, AND THAT WIDENED. `updated_at` is the moment of the
// previous write action on the NOTE, and that falls AFTER the starting point of a
// running run as soon as anything else was written to the row during that run
// (patching a title, renaming a speaker, the audio backfill job). An unstamped AI
// row then got a stamp INSIDE the window and survived as "created during the run" —
// exactly the row that "Regenerate" should replace, and the user saw old AI items
// come back.
//
// `created_at` is the creation moment of the NOTE. That lies by definition before
// every read of that row, and so before every possible starting point, and it never
// moves again. A row without a stamp cannot be proven newer than the starting point,
// and therefore counts guaranteed as old — the side where the ordinary merge rule
// applies, which already protects a person's rows.
const ROW_UNSTAMPED_ISO = `to_char(created_at AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * `->>'key'` of jsonb: the text of a member, null when the value is no object or the member is missing or null.
 * @param {unknown} v @param {string} key
 */
function textOf(v, key) {
    if (!isObject(v)) return null;
    const m = v[key];
    if (m === undefined || m === null) return null;
    return typeof m === 'string' ? m : JSON.stringify(m);
}

/** A value with its object keys sorted, so two rows compare like jsonb does (key order does not count). @param {unknown} v @returns {unknown} */
function canonical(v) {
    if (Array.isArray(v)) return v.map(canonical);
    if (!isObject(v)) return v;
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])]));
}

/**
 * The content of one artifact row WITHOUT the two stamps.
 *
 * This answers the question "has this row actually changed": the stamps themselves
 * do not count, otherwise every rewrite would report itself as a change. A row that
 * is not an object passes untouched, and "unknown" ends here as "changed"
 * (narrowing: the row then counts as touched during the run).
 * @param {unknown} v
 */
function artifactRowBody(v) {
    if (!isObject(v)) return JSON.stringify(canonical(v));
    const { createdAt: _c, touchedAt: _t, ...rest } = v;
    return JSON.stringify(canonical(rest));
}

/**
 * The merged value of one artifact column (action_items / decisions / questions).
 *
 * ── TWO STAMPS, ONE QUESTION ────────────────────────────────────────
 *   createdAt  when this row CAME INTO EXISTENCE (stays when rewritten).
 *   touchedAt  when this row last CHANGED in content.
 * Both from the database clock, both unreachable for the client: whatever comes in
 * is overwritten here.
 *
 * Three parts:
 *   1. If there is a row with the SAME id in the column that was touched after the
 *      starting point of the run, THAT row wins and what the writer sends is ignored.
 *   2. Otherwise: what the writer sends, with the stamps above.
 *   3. Only if there is a starting point: everything that is in the column now and
 *      was touched AFTER that starting point, and is not already in (1)/(2).
 *
 * ── WHY PART 1 EXISTS ───────────────────────────────────────────────
 * Part 3 only saves rows that were CREATED during the run. An existing AI item that
 * someone CHECKS OFF during that same run keeps its old `createdAt` and simply sits
 * in the fresh list — both conditions of part 3 fail, so the minutes-old snapshot of
 * the merge overwrote the check again. This part protects human input from during
 * the run, as the merge protects human input from before the read.
 *
 * The whole stored row wins, not a few fields of it: which field a person touched
 * cannot be seen here, and losing a fresh timestamp or assignee on one row does not
 * weigh against silently undoing a check or a correction.
 *
 * A stored value that is not an array counts as empty (the rule of parseJsonArray).
 * "Touched after the starting point" compares the stamps as text, like the SQL did;
 * a row without a stamp is never newer: unknown narrows.
 *
 * @param {unknown} storedValue  the column as it is now (opened)
 * @param {unknown} freshValue  what the writer sends
 * @param {{ since: string | null, now: string, unstamped: string }} clock  the run's starting point (null: no
 *   window), the database's NOW() of this transaction, and the stamp of a stored row that has none (the note's
 *   created_at), all in the format of DB_CLOCK_ISO
 * @returns {unknown[]}
 */
function mergeArtifacts(storedValue, freshValue, { since, now, unstamped }) {
    const stored = Array.isArray(storedValue) ? storedValue : [];
    const fresh = Array.isArray(freshValue) ? freshValue : [];
    /** @param {unknown} v */
    const touchedDuringTheRun = (v) => {
        if (!since) return false;
        const at = textOf(v, 'touchedAt');
        return at !== null && at > since;
    };
    /** @type {unknown[]} */
    const out = fresh.map((e) => {
        const id = textOf(e, 'id');
        const prev = id === null ? undefined : stored.find((p) => textOf(p, 'id') === id);
        if (prev !== undefined && touchedDuringTheRun(prev)) return prev;
        if (!isObject(e)) return e;
        const prevObj = isObject(prev) ? prev : null;
        const createdAt = prev === undefined ? now : (prevObj && prevObj.createdAt !== undefined ? prevObj.createdAt : unstamped);
        let touchedAt;
        if (prev === undefined) touchedAt = now;
        else if (artifactRowBody(e) !== artifactRowBody(prev)) touchedAt = now;
        else touchedAt = prevObj && prevObj.touchedAt !== undefined ? prevObj.touchedAt : unstamped;
        return { ...e, createdAt, touchedAt };
    });
    if (since) {
        const freshIds = new Set(fresh.map((f) => textOf(f, 'id')).filter((id) => id !== null));
        for (const kept of stored) {
            const id = textOf(kept, 'id');
            if (touchedDuringTheRun(kept) && (id === null || !freshIds.has(id))) out.push(kept);
        }
    }
    return out;
}

module.exports = { DB_CLOCK_ISO, ROW_UNSTAMPED_ISO, artifactRowBody, mergeArtifacts };
