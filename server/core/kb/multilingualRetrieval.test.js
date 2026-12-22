// @typecheck strict
'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { usePglitePool } = require('../../testUtils/pglitePool');
const { pg, close } = usePglitePool();
const db = require('../../db');
const { ingestLocally } = require('./localIngest');
const { ftsQueriesFor, lexicalSearch } = require('./localSearchSteps');
const { stemmer, retrievalPlan } = require('./retrievalPolicy');
after(async () => { await close(); await db.disconnectRedis(); });

// A lexical regression corpus. The same topic in different scripts is a
// distractor. No network, provider, real organisation or paid model required.
const corpus = [
    ['nl', 'Hoe werkt', 'aanvragen', 'ouderschapsverlof', 'reiskosten', 'vergoeding', 'verzekering', 'pensioen'],
    ['en', 'How does', 'work', 'parental leave', 'travel expenses', 'reimbursement', 'insurance', 'pension'],
    ['fr', 'Comment fonctionne', 'demande', 'congé parental', 'voyage', 'remboursement', 'assurance', 'retraite'],
    ['de', 'Wie funktioniert', 'Antrag', 'Elternzeit', 'Reisekosten', 'Erstattung', 'Versicherung', 'Rente'],
    ['es', 'Cómo funciona', 'solicitud', 'permiso parental', 'viaje', 'reembolso', 'seguro', 'jubilación'],
    ['ru', 'Как работает', 'заявление', 'отпуск', 'поездка', 'компенсация', 'страхование', 'пенсия'],
    ['ar', 'كيف يعمل', 'طلب', 'إجازة', 'السفر', 'التعويض', 'التأمين', 'التقاعد'],
    ['ja', '方法', '申請', '育児休暇', '旅費', '払い戻し', '保険', '年金'],
    ['zh', '如何', '申请', '育儿假', '差旅费', '报销', '保险', '养老金'],
    ['th', 'วิธี', 'สมัคร', 'การลา', 'ค่าเดินทาง', 'ชดเชย', 'ประกัน', 'บำนาญ'],
];

test('200 multilingual searches over real local inserts, with a separate inaccessible base', async t => {
    await pg.exec('CREATE TABLE documents (id uuid primary key, knowledge_base_id uuid, original_content text)');
    const allowed = randomUUID(), hidden = randomUUID();
    const cases = [];
    for (const [lang, prefix, verb, ...subjects] of corpus) {
        for (const topic of subjects) {
            const id = randomUUID();
            await pg.query('INSERT INTO documents VALUES ($1, $2)', [id, allowed]);
            await ingestLocally('owner', allowed, id, topic + ' ' + verb + ' 30', { lang });
            for (const q of [topic, verb + ' ' + topic, topic + ' ' + verb + '?', prefix + ' ' + topic + '?']) {
                cases.push({ q, id });
            }
        }
    }
    const foreign = randomUUID();
    await pg.query('INSERT INTO documents VALUES ($1, $2)', [foreign, hidden]);
    await ingestLocally('other', hidden, foreign, 'confidentialcode pensioen insurance 45');
    const client = await db.getClient();
    try {
        let hits = 0, reciprocal = 0;
        const durations = [];
        for (const { q, id } of cases) {
            const start = performance.now();
            const { rows, mode } = await lexicalSearch(client, [allowed], ftsQueriesFor(q));
            durations.push(performance.now() - start);
            assert.notEqual(mode, 'error');
            assert.ok(rows.every((/** @type {{knowledge_base_id:string}} */ r) => r.knowledge_base_id === allowed));
            const position = rows.findIndex((/** @type {{document_id:string}} */ r) => r.document_id === id);
            if (position >= 0 && position < 10) { hits++; reciprocal += 1 / (position + 1); }
        }
        durations.sort((a, b) => a - b);
        t.diagnostic(JSON.stringify({ cases: cases.length, hits, mrr10: reciprocal / cases.length, p95Ms: durations[189] }));
        assert.equal(cases.length, 200);
        assert.ok(hits >= 190);
        assert.ok(reciprocal / cases.length >= 0.9);
        for (const query of ['confidentialcode', 'nonesuchcode']) {
            const res = await lexicalSearch(client, [allowed], ftsQueriesFor(query));
            assert.notEqual(res.mode, 'error');
            assert.equal(res.rows.length, 0);
        }
        await pg.exec(`ALTER TABLE documents ADD COLUMN source_type text DEFAULT 'meeting',
            ADD COLUMN created_at timestamptz DEFAULT now(), ADD COLUMN metadata jsonb DEFAULT '{"version":"2.1","meetingDate":"2026-03-01"}'`);
        for (const [query, expected] of [['type:meeting version:2.1 date:2026-03 insurance', 1],
            ['type:upload insurance', 0], ['version:1.9 insurance', 0], ['date:2024 insurance', 0],
            ['insurance date:2024؟', 0], ['insurance version:2.1.', 1], ['insurance type:upload？', 0]]) {
            const plan = retrievalPlan(String(query), 5);
            const filtered = await lexicalSearch(client, [allowed], ftsQueriesFor(plan.query), plan.filters);
            assert.notEqual(filtered.mode, 'error');
            assert.equal(filtered.rows.length, expected);
        }
        for (const [code] of corpus) await client.query('SELECT $1::regconfig', [stemmer(code)]);
    } finally { client.release(); }
});
