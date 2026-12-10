// @typecheck strict
/**
 * The tag chips of the meeting library: every tag on the notes a reader may see, with how many notes carry it.
 *
 * `tags` is sealed on an organisation that encrypts transcripts (stores/transcriptCrypto.js), and SQL cannot look
 * inside an envelope: the tags of notes in clear are counted in SQL, the sealed ones are opened and counted here, and
 * the two are added up.
 *
 * transcriptCrypto is required directly, as in ./lookups.js: this edge closes no import cycle.
 */

const { getAll } = require('../../db');
const transcriptCrypto = require('../transcriptCrypto');
const { resolveForRows, ctxForRow } = require('./cryptoContexts');
const { parseJsonArray } = require('./jsonArrays');

/**
 * `tags` is a JSONB array written straight through by `PATCH /:id` and by the auto topic-tagger, so the count
 * defends itself twice:
 *   - a non-array value (a scalar from an unvalidated PATCH) counts as NO tags, the rule parseJsonArray applies on
 *     the read side, so one bad row can never take the chips down for everyone;
 *   - only STRING elements become chips: the client filters with `tags.includes(tag)` on the string.
 * A chip counts NOTES, not tag occurrences: a note whose array holds the same tag twice counts once.
 * `#>> '{}'` is the scalar-to-text extraction (a jsonb string without its quotes).
 */
const TAG_SOURCE = `LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(tags) = 'array' THEN tags ELSE '[]'::jsonb END) AS tag_of(value)`;
const TAG_TEXT = `(tag_of.value #>> '{}')`;
const TAG_FILTER = `jsonb_typeof(tag_of.value) = 'string' AND ${TAG_TEXT} <> ''`;

/**
 * @param {{ where: string | null, params: unknown[], limit: number }} input  `where`: the reader's ACL over
 *   transcriptions (null: every note, a super admin)
 * @returns {Promise<Array<{ tag: string, count: number }>>}  count DESC, tag ASC, at most `limit`
 */
async function listTagCounts({ where, params, limit }) {
    const acl = where ? `(${where}) AND ` : '';
    const clear = await getAll(
        `SELECT ${TAG_TEXT} AS tag, COUNT(DISTINCT transcriptions.id)::int AS count
           FROM transcriptions, ${TAG_SOURCE}
          WHERE ${acl}${TAG_FILTER}
          GROUP BY ${TAG_TEXT}`,
        params);
    /** @type {Map<string, number>} */
    const counts = new Map((clear || []).map((r) => [String(r.tag), Number(r.count) || 0]));
    const sealed = await getAll(
        `SELECT id, organization_id, tags FROM transcriptions WHERE ${acl}jsonb_typeof(tags) = 'object'`, params);
    const byOrg = await resolveForRows(sealed || []);
    for (const raw of sealed || []) {
        const opened = transcriptCrypto.decryptListColumns(raw, ctxForRow(byOrg, raw));
        const tags = new Set(parseJsonArray(opened.tags).filter((t) => typeof t === 'string' && t !== ''));
        for (const tag of tags) counts.set(tag, (counts.get(tag) || 0) + 1);
    }
    return [...counts].map(([tag, count]) => ({ tag, count }))
        .sort((a, b) => b.count - a.count || (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0))
        .slice(0, limit);
}

module.exports = { listTagCounts };
