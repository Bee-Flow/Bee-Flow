'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { usePglitePool } = require('../../testUtils/pglitePool');
const { pg, close } = usePglitePool();
const db = require('../../db');
const { ingestLocally } = require('./localIngest');
const { ensureKBChunksTable } = require('./kbChunksSchema');
const { ftsQueriesFor, lexicalSearch, queryCandidates, makeOrphanFilter, fuseCandidates } = require('./localSearchSteps');
const { supportingSources, selectSources, completeShortSources } = require('./sourceCoverage');

before(async () => {
    await pg.exec(`CREATE TABLE documents (id uuid primary key, knowledge_base_id uuid, original_content text,
        source_type text DEFAULT 'upload', created_at timestamptz DEFAULT now(), metadata jsonb DEFAULT '{}')`);
    await ensureKBChunksTable();
});
after(async () => { await close(); await db.disconnectRedis(); });

const base = randomUUID(), main = randomUUID(), guide = randomUUID();
const intro = { id: '1', document_id: main, kb_id: base, score: 0.9, score_kind: 'cpu' };
const detail = { ...intro, id: '2', score: 0.8 };
const extra = { ...intro, id: '3', document_id: guide, score: 0.016, score_kind: 'rrf', title: 'Optical alignment' };
const links = new Map([[extra.id, [{ id: intro.id, document: main, strong: false }]]]);

test('one supporting source can fill the last slot without changing the best hit or its confidence', () => {
    const ranked = [intro, detail];
    const choose = (row, limit = 2) => selectSources(ranked, [row], links, 'adjust', limit);
    assert.deepEqual(choose(extra), [intro, extra]);
    assert.deepEqual(choose(extra, 1), [intro]);
    assert.deepEqual(choose({ ...extra, kb_id: randomUUID() }), ranked);
    assert.deepEqual(choose({ ...extra, score: 0 }), ranked);
    assert.deepEqual(choose({ ...extra, document_id: main }), ranked);
    assert.deepEqual(selectSources([], [extra], links, 'empty', 5), []);
    assert.deepEqual(selectSources([...ranked, { ...extra, score: 0.001, score_kind: 'cpu' }], [extra], links, 'adjust', 2), ranked);
    assert.deepEqual(selectSources([detail], [extra], links, 'adjust', 2), [detail]);
    assert.deepEqual(selectSources([detail, intro], [extra], links, 'adjust', 2), [detail, intro]);
    assert.deepEqual(selectSources(ranked, [extra], new Map(), 'optical', 2), ranked);
    assert.deepEqual(selectSources(ranked, [extra], new Map(), 'optical alignments', 2), ranked);
    assert.deepEqual(selectSources(ranked, [extra], new Map(), 'Read Optical alignment', 2), [intro, extra]);
    const named = { ...detail, document_id: randomUUID(), title: 'Mirror service' };
    assert.deepEqual(selectSources([intro, named], [extra], links, 'Read Mirror service', 2), [intro, named]);
    assert.deepEqual(selectSources([...ranked, { ...extra, score: 0.4, score_kind: 'cpu' }], [extra], links, 'adjust', 2)[1].score, 0.4);
});

test('a higher vector rank cannot displace the most distinctive supporting match', () => {
    const another = { ...extra, document_id: randomUUID(), id: '4', score: 0.032 };
    const evidence = new Map([...links, [another.id, links.get(extra.id)]]);
    assert.deepEqual(selectSources([intro, detail], [another, extra], evidence, 'adjust', 2), [intro, extra]);
});

test('a shared title or repeated introduction alone cannot corroborate another document', () => {
    const rows = [intro, extra];
    const lexical = rows.map(row => ({ ...row, knowledge_base_id: base, shared_terms: ['optical'], content: 'Mirror service' }));
    assert.equal(supportingSources(rows, lexical).size, 0);
    lexical[0].content = 'Optical adjustment';
    assert.equal(supportingSources(rows, lexical).size, 0);
    lexical[1].content = 'Check optical focus';
    assert.equal(supportingSources(rows, lexical).size, 2);
    lexical[1].knowledge_base_id = randomUUID();
    assert.equal(supportingSources(rows, lexical).size, 0);
});

test('common terms cannot drown out a second source, including across scripts and metadata filters', async () => {
    const client = await db.getClient();
    try {
        for (const [common, topic, absent] of [['adjust telescope mirror', 'collimator', 'outdoor'],
            ['ajustar espejo telescopio', 'colimador', 'exterior'], ['調整 望遠 鏡', '光軸', '屋外']]) {
            const kb = randomUUID(), other = randomUUID(), doc = randomUUID(), second = randomUUID();
            async function add(id, scope, text, type = 'upload') {
                await pg.query('INSERT INTO documents(id, knowledge_base_id, source_type) VALUES ($1, $2, $3)', [id, scope, type]);
                await ingestLocally('owner', scope, id, text);
            }
            await add(doc, kb, topic + ' ' + common);
            await add(second, kb, topic);
            await add(randomUUID(), other, topic + ' ' + absent);
            await add(randomUUID(), kb, topic + ' ' + absent, 'meeting');
            await pg.query(`INSERT INTO kb_chunks(tenant_id, knowledge_base_id, document_id, chunk_id, content, tsv)
                SELECT 'owner', $1, $2, i, $3, to_tsvector('simple', repeat($3 || ' ', 5)) FROM generate_series(1, 25) i`, [kb, doc, common]);
            const query = [common, topic, absent].join(' ');
            const opts = { kbIds: [kb], topK: 5, vectorStr: null, pgvector: false, fts: ftsQueriesFor(query), filters: { type: 'upload' } };
            // A tool often sends two or three keywords rather than the full
            // question. One exact result must not end the search prematurely.
            const short = [topic, ...common.split(' ').slice(0, 2)].join(' ');
            const exact = await queryCandidates(client, { ...opts, fts: ftsQueriesFor(short) });
            assert.equal(exact.ftsResults.mode, 'AND');
            assert.deepEqual(exact.ftsResults.rows.map(row => row.document_id), [doc, second]);
            const partial = await lexicalSearch(client, [kb], ftsQueriesFor([common.split(' ')[0], topic, absent].join(' ')), opts.filters);
            assert.equal(partial.mode, 'OR');
            assert.ok(partial.rows.some(row => row.document_id === second));
            const { ftsResults, validDocIds } = await queryCandidates(client, opts);
            assert.equal(ftsResults.mode, 'OR');
            const hits = makeOrphanFilter(validDocIds)(ftsResults.rows);
            assert.equal(hits.length, 15);
            assert.ok(hits.every(hit => hit.knowledge_base_id === kb && [doc, second].includes(hit.document_id)));
            const pool = fuseCandidates([], hits, { query, topK: 5 });
            const anchor = pool.find(hit => hit.document_id === doc);
            const supplement = pool.find(hit => hit.document_id === second);
            assert.ok(anchor && supplement, topic);
            const evidence = supportingSources(pool, hits);
            assert.deepEqual(evidence.get(supplement.id), [{ id: anchor.id, document: doc, strong: false }]);
            assert.deepEqual(selectSources([anchor], pool, evidence, query, 2), [anchor, supplement]);
            await pg.query('DELETE FROM documents WHERE id=$1', [second]);
            const next = await queryCandidates(client, opts);
            const clean = makeOrphanFilter(next.validDocIds)(next.ftsResults.rows);
            assert.ok(clean.every(hit => hit.document_id === doc));
            assert.equal(supportingSources(pool, clean).size, 0);
        }
    } finally { client.release(); }
});

test('a narrow match stays first and never pulls in a partial title, a filtered source or a different base', async () => {
    const client = await db.getClient();
    const kb = randomUUID(), target = randomUUID(), companion = randomUUID();
    try {
        for (const [doc, scope, text, title, type] of [
            [target, kb, 'Prism alignment', '', 'upload'],
            [companion, kb, '# Prism calibration', '', 'upload'],
            [randomUUID(), kb, 'Warranty conditions', 'Prism coverage', 'upload'],
            [randomUUID(), kb, 'Prism release', '', 'meeting'],
            [randomUUID(), randomUUID(), 'Prism maintenance', '', 'upload'],
        ]) {
            await pg.query('INSERT INTO documents(id, knowledge_base_id, source_type) VALUES ($1, $2, $3)', [doc, scope, type]);
            await ingestLocally('owner', scope, doc, text, { title });
        }
        const query = 'prism alignment';
        const { rows, mode } = await lexicalSearch(client, [kb], ftsQueriesFor(query), { type: 'upload' });
        assert.equal(mode, 'AND');
        assert.deepEqual(rows.map(row => row.document_id), [target, companion]);
        const pool = fuseCandidates([], rows, { query, topK: 5 });
        for (const vectors of [[], [rows[1]]]) {
            const fused = fuseCandidates(vectors, rows, { query, topK: 1 });
            assert.equal(fused[0].document_id, target);
            assert.ok(fused[0].score > fused[1].score);
            assert.equal(selectSources(fused, fused, supportingSources(fused, rows), query, 1)[0].document_id, target);
        }
        const ranked = [1, 2, 3, 4, 5].map(i => ({ ...pool[0], id: 'hit' + i, score_kind: 'cpu', score: 0.9 }));
        const results = selectSources(ranked, pool, supportingSources(pool, rows), query, 5);
        assert.deepEqual(results.map(row => row.document_id), [target, target, target, target, companion]);
        const opts = { kbIds: [kb], topK: 5, vectorStr: null, pgvector: false, fts: ftsQueriesFor(query) };
        const beforeDelete = await queryCandidates(client, opts);
        assert.ok(beforeDelete.ftsResults.rows.some(row => row.document_id === companion));
        await pg.query('DELETE FROM documents WHERE id=$1', [target]);
        const afterDelete = await queryCandidates(client, opts);
        assert.deepEqual(makeOrphanFilter(afterDelete.validDocIds)(afterDelete.ftsResults.rows), []);
    } finally { client.release(); }
});

test('a failed optional probe keeps the general fallback and its order', async () => {
    const rows = Array.from({ length: 15 }, (_, id) => ({ id }));
    const client = { query: async (sql, params) => {
        if (sql.includes('LATERAL')) throw new Error('test unavailable');
        return { rows: params[0].includes(' OR ') ? rows : [] };
    } };
    assert.deepEqual(await lexicalSearch(client, [base], ftsQueriesFor('find tools for testing')), { rows, mode: 'OR' });
});

test('join only an overlapping continuation within the same base, tenant, document, page and budget', async () => {
    const overlap = '2. Center the reflection in the viewfinder.';
    const start = '1. Remove cap.\n' + overlap;
    const end = overlap + '\n3. Lock ring.';
    const client = await db.getClient();
    try {
        const insert = async (tenant, kb, doc, chunk, content, page) => (await pg.query(
            `INSERT INTO kb_chunks(tenant_id, knowledge_base_id, document_id, chunk_id, content, page_start)
             VALUES($1,$2,$3,$4,$5,$6) RETURNING id, content, chunk_id`, [tenant, kb, doc, chunk, content, page])).rows[0];
        const first = await insert('owner', base, guide, 0, start, 1);
        await insert('other', base, guide, 1, end, 1);
        await insert('owner', randomUUID(), guide, 1, end, 1);
        await insert('owner', base, main, 1, end, 1);
        await insert('owner', base, guide, 1, end, 2);
        await completeShortSources(client, [first]);
        assert.equal(first.content, start);
        const last = await insert('owner', base, guide, 1, end, 1);
        await completeShortSources(client, [first, last]);
        assert.equal(first.content, start + '\n3. Lock ring.');
        assert.equal(last.content, first.content);
        await insert('owner', base, guide, 2, 'Longer document', 1);
        const again = { ...first, content: start };
        await completeShortSources(client, [again]);
        assert.equal(again.content, start);
        for (const text of ['An unrelated section', overlap + 'x'.repeat(2490)]) {
            const doc = randomUUID();
            const row = await insert('owner', base, doc, 0, start, null);
            await insert('owner', base, doc, 1, text, null);
            await completeShortSources(client, [row]);
            assert.equal(row.content, start);
        }
    } finally { client.release(); }
});
