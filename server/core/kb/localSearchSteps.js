/** @typedef {import('pg').PoolClient} PoolClient */
// @typecheck
/**
 * The steps of a local KB search (./localSearch.js): the full-text query
 * strings, the candidate queries (vector + FTS, with the orphan filter), the
 * reciprocal rank fusion with its boosts, and the context-window expansion.
 * Every database step takes the connection the caller holds.
 */

const { language, stemmer, terms } = require('./retrievalPolicy');
const { supportingSources } = require('./sourceCoverage');
const log = require('../../telemetry/log');
const { candidateDocuments, keepDocument } = require('./documentCandidates.mts');
const { bestEffort } = require('../../utils/bestEffort');

// Cosine similarity floor — chunks below 0.35 are guaranteed noise.
const MIN_VEC_SCORE = 0.35;
// The RRF constant.
const RRF_K = 60;
// HNSW candidates examined per vector query (pgvector's default is 40): better recall for a little time.
const HNSW_EF_SEARCH = 100;

// Access boundary is kb_ids (authorized by every caller upstream);
// knowledge_base_id scoping already restricts to those KBs. We do
// NOT filter by the searcher's tenant_id — org-shared KBs are
// ingested under the KB owner's tenant, so a tenant_id = searcher
// filter wrongly hides every chunk for anyone but the ingester.
const VECTOR_SQL = `SELECT id, title, content, source_uri, document_id, chunk_id, chunk_type, knowledge_base_id, page_start,
                    1 - (embedding <=> $1::vector) AS vec_score
             FROM kb_chunks
             WHERE knowledge_base_id = ANY($2::text[]) AND embedding IS NOT NULL
             /* scope */
             ORDER BY embedding <=> $1::vector
             LIMIT $3`;

const FTS_SQL = `SELECT id, title, content, source_uri, document_id, chunk_id, chunk_type, knowledge_base_id, page_start,
                        GREATEST(
                            ts_rank_cd(tsv, websearch_to_tsquery($3::regconfig, $1)) * 1.5,
                            ts_rank_cd(tsv, websearch_to_tsquery('simple', $1))
                        ) AS fts_score
                 FROM kb_chunks
                 WHERE knowledge_base_id = ANY($2::text[])
                   AND (
                       tsv @@ websearch_to_tsquery($3::regconfig, $1)
                       OR tsv @@ websearch_to_tsquery('simple', $1)
                   )
                 /* scope */
                 ORDER BY fts_score DESC, id
                 LIMIT 15`;

/**
 * The FTS query strings: an AND-join first (stronger match — co-occurrence),
 * an OR-join to fall back on when AND finds nothing.
 * @param {string} query
 */
function ftsQueriesFor(query) {
    // Quoted individual terms preserve words such as "or" as literals.
    // PostgreSQL implicitly ANDs them. The word AND itself is searchable.
    const tokens = [...new Set(terms(query.slice(0, 4000)))].slice(0, 48);
    const words = tokens.map(w => '"' + w.replaceAll('"', '') + '"');
    const ftsAndQuery = words.join(' ');
    return { ftsAndQuery, ftsOrQuery: words.join(' OR '), ftsQueryStr: ftsAndQuery, config: stemmer(language(query)), tokens };
}

// Apply explicit metadata constraints inside every search, before LIMIT.
// Matching the KB as well as the document prevents cross-base joins.
/** @returns {[string, unknown[]]} */
function filtered(sql, params, filters) {
    if (!filters || !Object.keys(filters).length) return [sql.replace('/* scope */', ''), params];
    const args = [...params, JSON.stringify(filters)];
    const f = '$' + args.length + '::jsonb';
    const where = `AND EXISTS (SELECT 1 FROM documents d WHERE d.id::text = lower(kb_chunks.document_id)
        AND d.knowledge_base_id::text = kb_chunks.knowledge_base_id
        AND (${f}->>'type' IS NULL OR d.source_type = ${f}->>'type')
        AND (${f}->>'version' IS NULL OR d.metadata->>'version' = ${f}->>'version')
        AND (${f}->>'date' IS NULL OR coalesce(d.metadata->>'occurredAt', d.metadata->>'meetingDate',
            d.metadata->>'date', d.created_at::text) LIKE (${f}->>'date') || '%'))`;
    return [sql.replace('/* scope */', where), args];
}

// Both a narrow AND hit and a broad OR search can hide related sources.
// Stop at 16 hits per term and discard saturated probes rather than ranking
// an arbitrary sample from a large posting list.
const DISTINCTIVE_SQL = `WITH hits AS (
    SELECT word, hit.id, count(*) OVER (PARTITION BY word) AS frequency
    FROM unnest($1::text[]) AS words(word)
    CROSS JOIN LATERAL (
        SELECT id FROM kb_chunks
        WHERE knowledge_base_id = ANY($2::text[]) AND tsv @@ plainto_tsquery('simple', word)
        /* scope */
        LIMIT 16
    ) AS hit
), evidence AS (
    SELECT id, sum(1.0 / frequency) AS weight,
           array_agg(word) FILTER (WHERE frequency BETWEEN 2 AND 4) AS shared_terms
    FROM hits WHERE frequency < 16 GROUP BY id
), ranked AS (
    SELECT c.id, title, content, source_uri, document_id, chunk_id, chunk_type, knowledge_base_id, page_start,
           weight, shared_terms, row_number() OVER (PARTITION BY knowledge_base_id, document_id ORDER BY weight DESC, c.id) AS position
    FROM evidence JOIN kb_chunks c USING (id)
)
SELECT * FROM ranked ORDER BY position, weight DESC, id LIMIT 6`;

function singleSource(rows) {
    const anchor = rows[0];
    return anchor?.document_id && rows.length < 15 &&
        rows.every(row => row.knowledge_base_id === anchor.knowledge_base_id && row.document_id === anchor.document_id);
}

async function broadenSearch(client, { kbIds, tokens, filters }, rows, exact = false) {
    const probes = [...new Set(tokens.map(word => word.toLowerCase()))].slice(0, 12);
    try {
        const extra = await client.query(...filtered(DISTINCTIVE_SQL, [probes, kbIds], filters));
        const byId = new Map(extra.rows.map(row => [row.id, row]));
        if (exact) {
            // Preserve all exact hits in order. A partial match is eligible
            // only when its body shares a rare term with an exact passage.
            const anchors = new Set(rows.map(row => row.id));
            const links = supportingSources(extra.rows, extra.rows);
            const related = extra.rows.flatMap(row => {
                const supportFor = links.get(row.id)?.filter(peer => anchors.has(peer.id)).map(peer => peer.id);
                return supportFor?.length ? [{ ...row, supportFor }] : [];
            });
            if (!related.length) return rows;
            const primary = rows.map(row => ({ ...row, shared_terms: byId.get(row.id)?.shared_terms, exact: true }));
            return [...primary, ...related].slice(0, 15);
        }
        const merged = new Map();
        for (const [i, row] of rows.entries()) {
            const hit = extra.rows[i];
            if (hit) merged.set(hit.id, hit);
            merged.set(row.id, byId.get(row.id) || row);
        }
        return [...merged.values()].slice(0, 15);
    } catch (error) {
        log.warn('[LocalKBSearch] Exact term lookup failed', error.message);
        return rows;
    }
}

/**
 * The vector query, with hnsw.ef_search raised for this query alone.
 *
 * SET LOCAL lasts until the transaction ends, so the connection goes back to
 * the pool as it came. A session-wide SET stays on the pooled connection and
 * decides the recall of whichever vector query draws that connection next.
 *
 * The three statements are queued back to back on the one connection, before
 * the caller queues anything else, so nothing else runs inside the
 * transaction. COMMIT also ends a transaction that the SET or the query
 * aborted (Postgres rolls it back), so a failure in here never reaches the
 * queries after it: the search then carries on with the full-text results.
 * @param {PoolClient} client
 * @param {[string, string[], number]} params  the query vector, the knowledge base ids and the limit
 */
function vectorSearch(client, params, filters) {
    const begun = client.query(`BEGIN; SET LOCAL hnsw.ef_search = ${HNSW_EF_SEARCH}; SET LOCAL hnsw.iterative_scan = strict_order`);
    const [sql, args] = filtered(VECTOR_SQL, params, filters);
    const found = client.query(sql, args);
    const ended = client.query('COMMIT');
    begun.catch((e) => bestEffort('core/kb/localSearchSteps:vectorSearch#begin', e));
    ended.catch((e) => bestEffort('core/kb/localSearchSteps:vectorSearch#commit', e));
    return found.catch((err) => { log.warn(`[LocalKBSearch] Vector search failed: ${err.message}`); return { rows: [] }; });
}

/** @param {Record<string, string> | null} [filters] */
async function lexicalSearch(client, kbIds, fts, filters = null) {
    const { ftsAndQuery, ftsOrQuery, ftsQueryStr, config = 'simple' } = fts;
    if (!ftsQueryStr) return { rows: [], mode: 'none' };
    const run = text => client.query(...filtered(FTS_SQL, [text, kbIds, config], filters));
    try {
        const first = await run(ftsQueryStr);
        const scope = { kbIds, tokens: fts.tokens, filters };
        const multiTerm = fts.tokens?.length >= 2;
        if (multiTerm && singleSource(first.rows)) {
            const rows = await broadenSearch(client, scope, first.rows, true);
            return { rows, mode: 'AND' };
        }
        if (first.rows.length || !ftsOrQuery || ftsOrQuery === ftsAndQuery) return { rows: first.rows, mode: 'AND' };
        const fallback = await run(ftsOrQuery);
        const rows = multiTerm && fallback.rows.length === 15
            ? await broadenSearch(client, scope, fallback.rows) : fallback.rows;
        return { rows, mode: 'OR' };
    } catch (e) {
        log.warn('[LocalKBSearch] Full-text lookup failed', e.message);
        return { rows: [], mode: 'error' };
    }
}

// A lexical query started while the vector was being embedded owns its
// own short-lived connection. Never wait for a second lease while holding one.
async function queryCandidates(client, { kbIds, topK, vectorStr, pgvector, fts, lexical = null, filters = null }) {
    const vectorResults = pgvector && vectorStr
        ? await vectorSearch(client, [vectorStr, kbIds, topK * 2], filters)
        : { rows: [] };
    const ftsResults = lexical ? await lexical : await lexicalSearch(client, kbIds, fts, filters);
    const validDocIds = await candidateDocuments(
        async (sql, params) => (await client.query(sql, params)).rows, kbIds, [...vectorResults.rows, ...ftsResults.rows]
    ).catch(e => {
        log.warn('[LocalKBSearch] Document validation query failed:', e.message);
        return null;
    });
    // A partial match is only evidence for a live exact anchor. Independent
    // vector hits retain their usual handling if validation fails.
    if (ftsResults.rows.some(row => row.supportFor)) {
        const live = validDocIds ? makeOrphanFilter(validDocIds)(ftsResults.rows) : [];
        const anchors = new Set(live.filter(row => row.exact).map(row => row.id));
        ftsResults.rows = ftsResults.rows.filter(row => !row.supportFor || row.supportFor.some(id => anchors.has(id)));
    }
    return { vectorResults, ftsResults, validDocIds };
}

/**
 * A filter dropping rows whose document is gone (no-op when the lookup failed).
 * @param {{ id: string; }[] | null} validDocIds  null when the document check could not run
 */
function makeOrphanFilter(validDocIds) {
    const keep = validDocIds && keepDocument(validDocIds);
    return (rows) => keep ? rows.filter(keep) : rows;
}

/**
 * Reciprocal Rank Fusion of the two candidate lists, then the ToC penalty and
 * the heading boost. Resolves to the top `topK * 2` candidates for reranking.
 */
function fuseCandidates(cleanVecRows, cleanFtsRows, { query, topK }) {
    const scores = new Map();
    const contentMap = new Map();
    const supportScores = new Map();

    // Short queries (≤2 words) — boost FTS weight.
    // Single words like "phishing" are better matched by exact keyword
    // search than by embedding similarity (embeddings need more context).
    const queryWordCount = query.trim().split(/\s+/).filter(w => w.length >= 2).length;
    const ftsBoost = queryWordCount <= 2 ? 2.0 : 1.0;

    cleanVecRows.forEach((row, idx) => {
        const rank = idx + 1;
        scores.set(row.id, (scores.get(row.id) || 0) + 1 / (RRF_K + rank));
        contentMap.set(row.id, row);
    });

    cleanFtsRows.forEach((row, idx) => {
        const rank = idx + 1;
        const contribution = ftsBoost / (RRF_K + rank);
        scores.set(row.id, (scores.get(row.id) || 0) + contribution);
        if (row.supportFor) supportScores.set(row.id, contribution);
        if (!contentMap.has(row.id)) contentMap.set(row.id, row);
    });

    // Sort by fused score, deprioritize ToC chunks, and take top candidates for reranking
    const queryWords = query.toLowerCase().split(/\s+/).filter(w => w.length >= 4);
    return Array.from(scores.entries())
        .map(([id, score]) => {
            const row = contentMap.get(id);
            let adjustedScore = score;

            // Deprioritize ToC chunks (they match lots of keywords but have no real content)
            if (row.chunk_type === 'toc') {
                adjustedScore *= 0.3;
            }

            // Heading boost: if chunk starts with a heading matching query terms, boost it
            const headingMatch = (row.content || '').match(/^#{1,6}\s+(.+)$/m);
            if (headingMatch && queryWords.length > 0) {
                const headingLower = headingMatch[1].toLowerCase();
                const matchCount = queryWords.filter(w => headingLower.includes(w)).length;
                if (matchCount > 0) {
                    adjustedScore *= (1 + matchCount * 0.3); // 30% boost per matching word
                }
            }

            return {
                id: row.id,
                content: row.content,
                title: row.title || '',
                source_uri: row.source_uri || '',
                // A supplemental match must not leapfrog the exact passage
                // through a heading boost or an additional vector vote.
                score: supportScores.get(id) ?? adjustedScore,
                score_kind: 'rrf',
                ...(row.knowledge_base_id ? { kb_id: row.knowledge_base_id } : {}),
                document_id: row.document_id,
                chunk_id: row.chunk_id,
                // Null for everything ingested before the chunker stamped
                // pages; the citation renders without one.
                page_start: row.page_start ?? null,
            };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, topK * 2); // Cap candidates for reranking
}

/**
 * Context window expansion: fetch adjacent chunks for table completeness.
 * When a table chunk is found, we also pull its neighbors (chunk_id ± 1)
 * from the same document to give the agent the full picture. Appends to
 * `results` in place; a failure is logged and skipped.
 * @param {PoolClient} client
 */
async function expandContextWindow(client, results, filterOrphans) {
    if (results.length === 0) return;
    try {
        const existingIds = new Set(results.map(r => r.id));
        const adjacentRows = await client.query(
            `SELECT DISTINCT ON (c.id) c.id, c.title, c.content, c.source_uri, c.document_id, c.chunk_id, c.page_start, c.knowledge_base_id
             FROM kb_chunks c
             INNER JOIN (
                 SELECT tenant_id, knowledge_base_id, document_id, chunk_id FROM kb_chunks WHERE id = ANY($1::bigint[])
             ) h ON c.tenant_id = h.tenant_id AND c.knowledge_base_id = h.knowledge_base_id AND c.document_id = h.document_id
                AND c.chunk_id BETWEEN h.chunk_id - 1 AND h.chunk_id + 1
             WHERE c.id != ALL($1::bigint[])
             ORDER BY c.id
             LIMIT 10`,
            [results.map(r => r.id)]
        );

        // Apply orphan filter to adjacent chunks too
        const cleanAdjacentRows = filterOrphans(adjacentRows.rows);

        for (const adj of cleanAdjacentRows) {
            if (!existingIds.has(adj.id)) {
                existingIds.add(adj.id);
                results.push({
                    id: adj.id,
                    content: adj.content,
                    title: adj.title || '',
                    source_uri: adj.source_uri || '',
                    score: 0, // will be scored by reranker
                    score_kind: 'rrf',
                    ...(adj.knowledge_base_id ? { kb_id: adj.knowledge_base_id } : {}),
                    page_start: adj.page_start ?? null,
                    document_id: adj.document_id,
                    chunk_id: adj.chunk_id,
                });
            }
        }

        if (cleanAdjacentRows.length > 0) {
            log.info(`[LocalKBSearch] Context window: added ${cleanAdjacentRows.length} adjacent chunks`);
        }
    } catch (adjErr) {
        log.warn(`[LocalKBSearch] Context window expansion failed: ${/** @type {Error} */ (adjErr).message}`);
    }
}

module.exports = { lexicalSearch, MIN_VEC_SCORE, ftsQueriesFor, queryCandidates, makeOrphanFilter, fuseCandidates, expandContextWindow };
