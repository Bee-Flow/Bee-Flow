'use strict';
const assert = require('node:assert/strict');
const kb = 'c0ffee00-1000-4000-8000-000000000001';

async function seed({ fromServer, org, uid, query, write }, documents) {
    const config = fromServer('./stores/configStore');
    await config.setConfig('ai', {
        providers: [{
            id: 'benchmark', name: 'Benchmark', type: 'openai', url: 'https://benchmark.invalid/v1',
            model: 'gpt-4o', apiKey: 'fixture-only',
        }],
        defaultProviderId: 'benchmark', model: 'gpt-4o',
    });
    await config.setConfig('kb_provider', 'local');
    await config.setConfig('cpu_reranker_enabled', false);
    const schema = fromServer('./core/kb/kbChunksSchema');
    await schema.ensureKBChunksTable();
    await schema.ensureKBChunksTable(17);
    assert.ok(schema.isPgvectorAvailable());
    await query(`INSERT INTO knowledge_bases(id, tenant_id, name, organization_id, is_published)
        VALUES ($1, $2, 'Synthetic manuals', $3, true)`, [kb, uid(0), org]);
    // One exact term and one deterministic vector per document. Every tenth
    // document has a neighbour to exercise the context expansion as well.
    const start = performance.now();
    const seeded = await query(`WITH docs AS (
        INSERT INTO documents(id, tenant_id, knowledge_base_id, title, chunk_count)
        SELECT md5('fixture'||n)::uuid, $1, $2, 'fixture'||n, CASE WHEN n%10=0 THEN 2 ELSE 1 END
        FROM generate_series(1, $3::int) n RETURNING *
    ), numbered AS (
        SELECT *, substring(title from 8)::int AS n FROM docs
    )
    INSERT INTO kb_chunks(tenant_id, knowledge_base_id, document_id, chunk_id, title, content, tsv, embedding)
    SELECT tenant_id, knowledge_base_id::text, id::text, part, title,
        CASE WHEN part=0 THEN title || ' instructions' ELSE 'Supplementary section' END,
        to_tsvector('simple', CASE WHEN part=0 THEN title ELSE 'Supplementary' END),
        CASE WHEN part=0 THEN ARRAY(SELECT CASE WHEN (n & (1 << i)) = 0 THEN -1 ELSE 1 END
            FROM generate_series(0,16) i)::vector END
    FROM numbered CROSS JOIN LATERAL generate_series(0,chunk_count-1) part`, [uid(0), kb, documents]);
    assert.equal(seeded.rowCount, documents + Math.floor(documents / 10));
    await query('ANALYZE documents, kb_chunks');
    write({ phase: 'corpus', documents, chunks: seeded.rowCount, seedMs: Math.round(performance.now() - start) });
}

module.exports = { kb, seed };
