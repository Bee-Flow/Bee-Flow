import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { readTurn, search } from './automation-benchmark/chat.cjs';
import { atRate, results, chatTarget } from './automation-benchmark/mixed.cjs';
import { parseSse } from '../server/journeys/stubs.testkit.js';

const frame = (event, data) => 'event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n';
const content = frame('content', { text: 'Benchmark response after 25 ms. Complete.' });
const source = frame('kb_sources', { sources: [{ title: 'fixture10', documentId: 'ref' }] });
const done = frame('done', {});

test('one in four turns uses retrieval and that work reaches both sticky replicas', () => {
    const turns = Array.from({ length: 1000 }, (_, i) => chatTarget(i, 1000));
    assert.equal(new Set(turns.map(t => t.n)).size, 1000);
    assert.ok(turns.every(t => t.n >= 1 && t.n <= 1000));
    const attached = turns.filter(t => t.attached);
    assert.equal(attached.length, 250);
    assert.equal(attached.filter(t => t.n % 2).length, 125);
});

test('readTurn handles split frames, comments, multiple frames and CRLF, and checks citations', async () => {
    const prefix = ': heartbeat\n\n' + frame('phase', { name: 'start' }) + frame('content', { text: '  ' });
    const data = Buffer.from((prefix + source + content + done).replaceAll('\n', '\r\n'));
    const bytes = [data.subarray(0, 7), data.subarray(7, 86), data.subarray(86)];
    const timing = await readTurn(bytes, parseSse, 'fixture10', performance.now() - 150);
    assert.ok(timing.firstMs >= 150 && timing.totalMs >= timing.firstMs);
    assert.equal(timing.providerMs, 25);
    assert.equal(timing.overheadMs, timing.firstMs - 25);
    await assert.rejects(readTurn(bytes, parseSse, 'fixture11', 0), { code: 'CITATION_MISSING' });
});

test('a 200 is insufficient if the chat is interrupted, has no content or emits an error', async () => {
    for (const raw of [content, done, content + frame('error', { message: 'private' }) + done]) {
        await assert.rejects(readTurn([Buffer.from(raw)], parseSse, null, 0), { code: /^CHAT_(ERROR|INCOMPLETE)$/ });
    }
});

test('the search workload verifies the requested document, not only the response status', async () => {
    const ctx = { cookies: ['synthetic'] };
    const http = { request: async () => ({ statusCode: 200, body: { json: async () => ({
        chunks: [{ title: 'fixture10', document_id: 'doc' }],
    }) } }) };
    await search(ctx, http, 1, 'fixture10');
    await assert.rejects(search(ctx, http, 1, 'fixture9'), { code: 'KB_MISSING' });
});

test('scheduled reads report lost work instead of hiding it in percentiles', async () => {
    const run = results();
    await atRate({ start: performance.now() - 2000, seconds: 1 }, 3, 1, () => assert.fail(), run.dropped);
    assert.equal(run.failures(), 3);
    await run.record(async () => { throw Object.assign(Error('private'), { code: 'private message' }); });
    assert.deepEqual(run.errors, { DROPPED: 3, INVALID_RESPONSE: 1 });
    assert.deepEqual(run.times, []);
});

test('invalid benchmark targets and durations are rejected before Docker starts', { skip: process.platform === 'win32' }, () => {
    for (const args of [
        ['https://example.invalid'], ['--seconds', '60'], ['--mixed', '--seconds', '-1'],
        ['--mixed', '--seconds', '3601'], ['--mixed', '--seconds', '30.5'],
        ['--mixed', '--seconds', '60', '--smoke'], ['--mixed', '--seconds'],
        ['--cross-replica', '--mixed'], ['--cross-replica', '--seconds', '60'],
    ]) {
        const res = spawnSync('bash', ['scripts/automation-benchmark/run.sh', ...args], { encoding: 'utf8' });
        assert.equal(res.status, 2);
        assert.match(res.stderr, /Usage:/);
    }
});
