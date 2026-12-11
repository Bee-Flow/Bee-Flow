// @typecheck
/**
 * The content reads of the transcription store: the library list, the tag
 * listing for knowledge sources, and the detail read. Each applies the read
 * rule from ./acl.js.
 *
 * stores/transcriptCrypto.js (and through it the row shapes) sits in the server's big import
 * cycle, so this module does not require it: the barrel
 * (stores/transcriptionStore.js) hands it in, and the cycle does not grow by
 * the files the store was split into.
 */

const { getOne, getAll } = require('../../db');
const { initDB } = require('./schema');
const { parseJsonArray } = require('./jsonArrays');
const { DB_CLOCK_ISO } = require('./artifactWindow');
const { buildReadAcl, readAclClauses } = require('./acl');

/**
 * The per-row aggregates the LIBRARY rail needs (Meeting Notes artboard 1a:
 * "27 jul · 1:01 · 14 acties open"), computed in Postgres so a list row never
 * ships the action_items array itself:
 *   actions_total   — how many action items the note carries
 *   actions_open    — how many of those are not done (`done` is a client-set
 *                     flag; compared as text, so a stray "yes" cannot throw
 *                     the way a ::boolean cast on it would — and one bad row
 *                     must never take the whole list down)
 *   failure_reason  — a failed note stores WHY in `summary` (upload.js /
 *                     reprocess.js write `Transcription failed: …` there);
 *                     surfaced under its own name so the client stops
 *                     reading a summary that is not one
 * A non-array `action_items` (a JSON scalar from an unvalidated PATCH) counts
 * as empty, matching parseJsonArray on the read side.
 */
// action_items is sealed (stores/transcriptCrypto.js), so the counts come from
// the two counters written with it. A row from before the counters (NULL) is
// still in clear, and the array is counted in SQL for exactly those. The
// failure reason lives in `summary`, which is encrypted, and is derived in Node
// from the summary the list already carries.
const COUNTED_ITEMS = `CASE WHEN jsonb_typeof(action_items) = 'array' THEN action_items ELSE '[]'::jsonb END`;
const LIST_AGGREGATES = `
                    COALESCE(action_items_total, jsonb_array_length(${COUNTED_ITEMS}), 0)::int AS actions_total,
                    COALESCE(action_items_open, (SELECT COUNT(*) FROM jsonb_array_elements(${COUNTED_ITEMS}) AS ai
                      WHERE COALESCE(ai->>'done', 'false') <> 'true'))::int AS actions_open`;

/**
 * Keyset cursor for a walk in creation order (newest first): only rows that
 * come after `after`. The cursor row's own created_at is read from the
 * database: a JS Date carries milliseconds and the column microseconds, and
 * comparing against the rounded value would skip rows in the same
 * millisecond. The passed value only stands in when the cursor row was
 * deleted mid-pass.
 * @param {{ createdAt?: string | Date | null, id?: string } | null | undefined} after
 * @param {any[]} params  appended to
 * @param {string[]} where  appended to
 */
function pushCreatedCursor(after, params, where) {
    if (!after || !after.id) return;
    params.push(String(after.id), after.createdAt || null);
    const idP = `$${params.length - 1}`;
    const atP = `$${params.length}`;
    where.push(`(created_at, id) < (COALESCE((SELECT t.created_at FROM transcriptions t WHERE t.id = ${idP}), ${atP}::timestamptz), ${idP})`);
}

/**
 * The WHERE of listByTag and its parameters (the page size and offset are added by the caller).
 *
 * `tags` is sealed on an organisation that encrypts transcripts, and SQL cannot look inside an envelope: a row in
 * clear is matched in SQL, a sealed row is fetched and matched once opened.
 * @param {string} tag
 * @param {string} readerId
 * @param {{ orgIds?: string[], userGroupIds?: string[], since?: string | Date | null, limit?: number, order?: 'updated' | 'created', after?: { createdAt: string | Date, id: string } | null }} ctx
 */
function tagQuery(tag, readerId, { orgIds = [], userGroupIds = [], since = null, limit = 200, order = 'updated', after = null }) {
    /** @type {any[]} */
    const params = [JSON.stringify([tag])];
    const where = [`(tags @> $1::jsonb OR jsonb_typeof(tags) = 'object')`, `status = 'completed'`];
    if (since) {
        params.push(since);
        where.push(`updated_at > $${params.length}`);
    }
    const byCreated = order === 'created';
    if (byCreated) pushCreatedCursor(after, params, where);
    const acl = readAclClauses(readerId, { orgIds, userGroupIds }, params.length);
    params.push(...acl.params);
    where.push(`(${acl.clauses.join(' OR ')})`);
    return { where, params, byCreated, want: Math.min(Math.max(Number(limit) || 200, 1), 1000) };
}

/**
 * One opened row of listByTag, in the shape the knowledge-base source reads.
 * @param {Record<string, any>} r
 */
function shapeTagged(r) {
    return {
        id: r.id,
        title: r.title || '',
        summary: r.summary || '',
        decisions: parseJsonArray(r.decisions),
        questions: parseJsonArray(r.questions),
        actionItems: parseJsonArray(r.action_items),
        tags: parseJsonArray(r.tags),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        organizationId: r.organization_id || null,
        userId: r.user_id,
    };
}

/**
 * @param {{ transcriptCrypto: any, shapeRow: Function, mapRow: Function, readableThroughProject: Function }} deps
 */
function createReads({ transcriptCrypto, shapeRow, mapRow, readableThroughProject }) {
    /** @param {string} userId @param {{ limit?: number, offset?: number, orgIds?: string[] | null, userGroupIds?: string[], isSuperAdmin?: boolean }} [opts] */
    async function getTranscriptions(userId, { limit = 50, offset = 0, orgIds = [], userGroupIds = [], isSuperAdmin = false } = {}) {
        await initDB();
        // Super admins (resolveUserOrgIds === null) see every transcription
        // unconditionally — mirrors the bypass that exists in agents/KBs.
        if (isSuperAdmin) {
            const rows = await getAll(
                `SELECT id, user_id, organization_id, title, file_name, language, duration_seconds, speaker_count, segment_count,
                        shared_with, is_published, shared_groups, created_at, updated_at, provider, status, source, talk_room_token, meet_meeting_code, tags, project_id,
                        LEFT(COALESCE(full_text, ''), 2000) AS full_text_snippet,
                        full_text_snippet_enc,
                        LEFT(COALESCE(summary, ''), 400) AS summary_snippet,
                        summary_snippet_enc,${LIST_AGGREGATES}
                 FROM transcriptions
                 ORDER BY created_at DESC LIMIT $1 OFFSET $2`,
                [limit, offset]
            );
            const byOrg = await transcriptCrypto.resolveForRows(rows);
            return rows.map(r => ({
                ...mapRow(r, transcriptCrypto.ctxForRow(byOrg, r)),
                isOwner: r.user_id === userId, ownerId: r.user_id,
            }));
        }
        // Normal user: own rows + legacy per-user shares + published-to-my-org rows.
        // We build the WHERE clause incrementally so an empty orgIds / userGroupIds
        // never reaches Postgres as ANY('{}'::text[]) / ?| ARRAY[]::text[] — both
        // of which the `pg` driver mishandles in some versions.
        /** @type {unknown[]} */
        const params = [userId, limit, offset, JSON.stringify([userId])];
        const clauses = [`user_id = $1`, `shared_with @> $4::jsonb`];
        if (Array.isArray(orgIds) && orgIds.length > 0) {
            params.push(orgIds);
            const orgParamIdx = params.length;
            if (Array.isArray(userGroupIds) && userGroupIds.length > 0) {
                params.push(userGroupIds);
                const groupParamIdx = params.length;
                clauses.push(
                    `(is_published = true AND organization_id = ANY($${orgParamIdx}::text[]) AND (shared_groups = '[]'::jsonb OR shared_groups ?| $${groupParamIdx}::text[]))`
                );
            } else {
                clauses.push(
                    `(is_published = true AND organization_id = ANY($${orgParamIdx}::text[]) AND shared_groups = '[]'::jsonb)`
                );
            }
        }
        const rows = await getAll(
            `SELECT id, user_id, organization_id, title, file_name, language, duration_seconds, speaker_count, segment_count,
                    shared_with, is_published, shared_groups, created_at, updated_at, provider, status, source, talk_room_token, meet_meeting_code, tags, project_id,
                    LEFT(COALESCE(full_text, ''), 2000) AS full_text_snippet,
                    full_text_snippet_enc,
                    LEFT(COALESCE(summary, ''), 400) AS summary_snippet,
                    summary_snippet_enc,${LIST_AGGREGATES}
             FROM transcriptions
             WHERE ${clauses.join(' OR ')}
             ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
            params
        );
        const byOrg = await transcriptCrypto.resolveForRows(rows);
        return rows.map(r => ({
            ...mapRow(r, transcriptCrypto.ctxForRow(byOrg, r)),
            isOwner: r.user_id === userId, ownerId: r.user_id,
        }));
    }

    /**
     * Meetings carrying a tag, that this reader may actually open.
     *
     * ── THE READER IS THE KNOWLEDGE BASE'S OWNER, AND THAT IS THE POINT ─
     * A `meeting_tag` knowledge source (K7) turns "every meeting tagged sales"
     * into documents somebody else can search. That WIDENS who can read those
     * summaries — which is exactly why this applies the same read ACL a person
     * opening one note gets, with the KB owner as the reader, rather than
     * enumerating the tag and trusting the caller. A source in a knowledge base
     * shared with the whole organisation can only ever contain meetings its owner
     * could already open.
     *
     * @param {string} tag
     * @param {string} readerId
     * @param {{ orgIds?: string[], userGroupIds?: string[], since?: string | Date | null, limit?: number, order?: 'updated' | 'created', after?: { createdAt: string | Date, id: string } | null }} [ctx]
     */
    async function listByTag(tag, readerId, ctx = {}) {
        await initDB();
        if (!tag || !readerId) return [];
        const { where, params, byCreated, want } = tagQuery(tag, readerId, ctx);
        params.push(want);
        const limitAt = params.length;
        params.push(0);
        const offsetAt = params.length;

        /** @type {ReturnType<typeof shapeTagged>[]} */
        const out = [];
        // Pages until `want` rows carry the tag: sealed rows of other tags are read and dropped on the way.
        for (let offset = 0; out.length < want; offset += want) {
            params[offsetAt - 1] = offset;
            const rows = await getAll(
                `SELECT id, title, summary, decisions, questions, action_items, tags,
                        created_at, updated_at, organization_id, user_id
                   FROM transcriptions
                  WHERE ${where.join(' AND ')}
                  ORDER BY ${byCreated ? 'created_at DESC, id DESC' : 'updated_at DESC, id DESC'}
                  LIMIT $${limitAt} OFFSET $${offsetAt}`,
                params,
            );
            // This feeds knowledge-base ingestion, so it carries real content columns
            // and has to open them. One context per organisation in the result set.
            const byOrg = await transcriptCrypto.resolveForRows(rows);
            for (const raw of rows || []) {
                const note = shapeTagged(transcriptCrypto.decryptRow(raw, transcriptCrypto.ctxForRow(byOrg, raw)));
                if (note.tags.includes(tag) && out.length < want) out.push(note);
            }
            if (!rows || rows.length < want) break;
        }
        return out;
    }

    /**
     * `read_at` travels along: the moment THIS read happened, from the
     * database's own clock. A reader that then computes for minutes (the
     * regeneration makes four LLM calls before it writes) needs that moment as
     * its starting point — see artifactColumnSql. It is in the same SELECT as
     * the row because it is about that row, and it comes from the same source
     * as the stamps it will later be compared against.
     */
    async function getTranscription(id, userId, ctx = {}) {
        await initDB();
        if (ctx.isSuperAdmin) {
            const r = await getOne(`SELECT *, ${DB_CLOCK_ISO} AS read_at FROM transcriptions WHERE id = $1`, [id]);
            if (!r) return null;
            return shapeRow(r, userId, await transcriptCrypto.resolveTranscriptCrypto(r.organization_id || null));
        }
        const { clauses, params } = buildReadAcl(id, userId, ctx);
        const r = await getOne(
            `SELECT *, ${DB_CLOCK_ISO} AS read_at FROM transcriptions WHERE id = $1 AND (${clauses.join(' OR ')})`,
            params
        );
        if (r) return shapeRow(r, userId, await transcriptCrypto.resolveTranscriptCrypto(r.organization_id || null));
        // Not readable by the ACL above; it may still be a meeting note filed into
        // a project the caller is a member of. A second read, taken only on a miss,
        // so the common owner path stays one query.
        const filed = await readableThroughProject(id, userId, `*, ${DB_CLOCK_ISO} AS read_at`);
        if (!filed) return null;
        const note = shapeRow(filed.row, userId, await transcriptCrypto.resolveTranscriptCrypto(filed.row.organization_id || null));
        return { ...note, projectRole: filed.role };
    }

    return { getTranscriptions, listByTag, getTranscription };
}

module.exports = { LIST_AGGREGATES, createReads };
