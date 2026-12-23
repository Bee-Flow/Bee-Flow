// @typecheck strict
'use strict';

const { relevant, terms } = require('./retrievalPolicy');
const { CHUNK_SIZE_FLEX, estimateTokens } = require('./chunkPrimitives');

/** @typedef {string | number} Id
 * @typedef {{id: Id, kb_id?: string, document_id?: string, title?: string, content: string, chunk_id: number, score: number, score_kind: string}} Passage
 * @typedef {{id: Id, knowledge_base_id: string, document_id: string, content: string, shared_terms: string[] | null, chunk_type: string, exact?: boolean}} LexicalHit
 * @typedef {Map<Id, {id: Id, document: string, strong: boolean}[]>} Links
 */

/** @param {Passage} a @param {Passage} b */
function sameSource(a, b) {
    return a.kb_id === b.kb_id && a.document_id === b.document_id;
}

// A rare query term must connect two different documents within one base.
// Only validated lexical hits participate. Never infer a link from a title
// fragment or a word seen in just one document.
/** @param {{id: Id}[]} rows @param {LexicalHit[]} lexical @param {{id: Id}[]} vectors */
function supportingSources(rows, lexical, vectors = []) {
    const evidence = lexical.flatMap(row => {
        if (!row.shared_terms?.length || !row.document_id || row.chunk_type === 'toc') return [];
        // The text index also includes the title and repeated document intro.
        // Only a word in the passage itself can corroborate another passage.
        const body = new Set(terms(row.content.toLowerCase()));
        return [{ ...row, shared_terms: row.shared_terms.filter(word => body.has(word)) }];
    });
    /** @type {Links} */
    const links = new Map();
    // Keep lexical order for the supporting slot. Vector similarity already
    // influences the main ranking and can favor a less distinctive match.
    for (const hit of evidence) {
        if (!rows.some(row => row.id === hit.id)) continue;
        const peers = evidence.filter(other => other.knowledge_base_id === hit.knowledge_base_id &&
            other.document_id !== hit.document_id && other.shared_terms.some(word => hit.shared_terms.includes(word)));
        if (peers.length) links.set(hit.id, peers.map(peer => ({
            id: peer.id, document: peer.document_id, strong: peer.exact === true || vectors.some(vector => vector.id === peer.id),
        })));
    }
    return links;
}

/** @param {Passage} row @param {string} query */
function namedSource(row, query) {
    const title = row.title?.normalize('NFC').trim().toLowerCase();
    if (!title || !query.includes(title) || terms(title).length < 2) return false;
    return (' ' + terms(query).join(' ') + ' ').includes(' ' + terms(title).join(' ') + ' ');
}

/** @param {Passage} row @param {Passage[]} selected @param {Links} links */
function corroborated(row, selected, links) {
    return links.get(row.id)?.some(peer => selected.some(hit => hit.kb_id === row.kb_id &&
        (hit.id === peer.id || (peer.strong && hit.document_id === peer.document))));
}

// Keep the best answer. Reserve at most one other slot for an explicitly
// named source or a corroborated, otherwise missing document. Preserve the
// original fusion score instead of inventing a model confidence.
/** @param {Passage[]} ranked @param {Passage[]} candidates @param {Links} links @param {string} query @param {number} topK */
function selectSources(ranked, candidates, links, query, topK) {
    const selected = ranked.filter(row => relevant(row, 0)).slice(0, topK);
    if (!selected.length || topK < 2) return selected;
    const normalized = query.normalize('NFC').toLowerCase();
    const rejected = new Set(ranked.filter(row => !relevant(row, 0)).map(row => row.id));
    const eligible = candidates.filter(row => row.document_id && row.kb_id && !rejected.has(row.id) && relevant(row, 0));
    const missing = eligible.filter(row => !selected.some(hit => sameSource(hit, row)));
    const retained = selected.slice(0, topK - 1);
    if (selected.length === topK && namedSource(selected[topK - 1], normalized)) return selected;
    const support = missing.find(row => namedSource(row, normalized)) ||
        [...links.keys()].map(id => missing.find(row => row.id === id))
            .find(row => row && corroborated(row, retained, links));
    if (!support) return selected;
    if (selected.length === topK) selected.pop();
    selected.push(ranked.find(hit => hit.id === support.id && relevant(hit, 0)) || support);
    return selected;
}

// The chunker repeats the last part of a passage at the next boundary.
// Require a substantial exact overlap before treating a short tail as a
// continuation, and never cross a citation page or exceed the chunk budget.
/** @param {string} first @param {string} second */
function joinContinuation(first, second) {
    for (let size = Math.min(256, first.length, second.length); size >= 32; size--) {
        if (!first.endsWith(second.slice(0, size))) continue;
        const combined = first + second.slice(size);
        return estimateTokens(combined) <= CHUNK_SIZE_FLEX ? combined : null;
    }
    return null;
}

/** @param {import('pg').PoolClient} client @param {Passage[]} rows */
async function completeShortSources(client, rows) {
    const { rows: neighbors } = await client.query(
        `SELECT h.id AS anchor, c.content
         FROM kb_chunks h JOIN kb_chunks c
           ON c.tenant_id = h.tenant_id AND c.knowledge_base_id = h.knowledge_base_id
          AND c.document_id = h.document_id AND c.chunk_id = 1 - h.chunk_id
          AND c.page_start IS NOT DISTINCT FROM h.page_start
         WHERE h.id = ANY($1::bigint[]) AND h.chunk_id IN (0, 1)
           AND c.chunk_type IS DISTINCT FROM 'toc' AND length(c.content) <= $2
           AND NOT EXISTS (SELECT 1 FROM kb_chunks more WHERE more.tenant_id = h.tenant_id
               AND more.knowledge_base_id = h.knowledge_base_id AND more.document_id = h.document_id
               AND more.chunk_id = 2)`,
        [rows.map(row => row.id), CHUNK_SIZE_FLEX * 4]);
    for (const row of rows) {
        const other = neighbors.find(hit => hit.anchor === row.id);
        if (!other) continue;
        const text = row.chunk_id === 0 ? joinContinuation(row.content, other.content) : joinContinuation(other.content, row.content);
        if (text) row.content = text;
    }
}

module.exports = { supportingSources, selectSources, completeShortSources };
