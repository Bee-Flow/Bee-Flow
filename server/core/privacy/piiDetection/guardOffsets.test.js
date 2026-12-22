// Guard ranges count Python code points. Tokenisation slices JavaScript strings.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { detectPiiViaCpuModel, probeViaGuard } = require('./guardClient');
const { tokenizeText } = require('./tokenizer');
const { windowText } = require('./windowing');
const { MAX_REQUEST_CHARS, WINDOW_OVERLAP_CHARS } = require('./requestShaping');

const count = value => Array.from(value).length;

async function guard(t, answer) {
    const server = http.createServer((req, res) => {
        req.resume();
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(answer));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(async () => {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    });
    return { url: `http://127.0.0.1:${server.address().port}` };
}

test('an emoji before an email cannot shift its last characters outside the mask', async t => {
    const prefix = '📬 👋🏼 Naar: ';
    const value = 'léa.voorbeeld@example.org';
    const text = prefix + value + '.';
    const endpoint = await guard(t, {
        entities: [{ category: 'Email', offset: count(prefix), length: count(value), text: value, confidence: 0.99 }],
    });
    const result = await detectPiiViaCpuModel(text, ['Email'], 0.7, endpoint);
    const { tokenizedText, tokenMap } = tokenizeText(text, result.entities);
    assert.deepEqual(Object.values(tokenMap), [value]);
    assert.equal(tokenizedText, prefix + '[email_1].');
});

test('a partial scan marks the exact prefix even when it found no entities', async t => {
    const prefix = '🌱 OK 📬';
    const text = prefix + ' pending 🚲';
    const endpoint = await guard(t, {
        entities: [], degraded: true, degraded_reason: 'oversize',
        processed_chars: count(prefix), total_chars: count(text),
    });
    const result = await detectPiiViaCpuModel(text, ['Email'], 0.7, endpoint);
    assert.equal(result.degraded, true);
    assert.equal(text.slice(0, result.processedChars), prefix);
    assert.equal(result.totalChars, text.length);
});

test('both ends of a custom match are local to the text sent to the guard', async t => {
    const prefix = '📁 ';
    const part = 'Project 🚲 in test';
    const text = prefix + part + ' 🚀';
    const endpoint = await guard(t, {
        entities: [],
        custom_entities: [{ category: 'cdt_launch', offset: count(prefix), length: count(part), text: part, confidence: 0.99 }],
    });
    const result = await detectPiiViaCpuModel(text, [], 0.7, endpoint, 'interactive', [{ id: 'cdt_launch', prompt: 'launch' }]);
    const [match] = result.customEntities;
    assert.equal(match.offset, prefix.length);
    assert.equal(match.length, part.length);
    assert.equal(text.slice(match.offset, match.offset + match.length), part);
});

test('custom recogniser previews translate ranges in their own input', async t => {
    const texts = ['📁 abc 🟢', 'éa', '🌱 🍀'];
    const candidates = [[2, 2, 3], [0, 2, 7], [1, 0, 2], [0, 2, 5]]
        .map(([text_idx, start, end]) => ({ text_idx, start, end, label: 'example', score: 0.9 }));
    const endpoint = await guard(t, { candidates, model_ready: true });
    const response = await probeViaGuard(endpoint, texts, { example: 'something' });
    assert.deepEqual(response.candidates.map(c => texts[c.text_idx].slice(c.start, c.end)), ['🍀', 'abc 🟢', 'éa', 'abc']);
});

test('neither side of an overlapping window splits an emoji', () => {
    for (const edge of [MAX_REQUEST_CHARS, MAX_REQUEST_CHARS - WINDOW_OVERLAP_CHARS]) {
        const text = 'a'.repeat(edge - 1) + '🌱' + 'b'.repeat(MAX_REQUEST_CHARS);
        const windows = windowText(text);
        let covered = 0;
        for (const [start, chunk] of windows) {
            assert.doesNotMatch(chunk, /\p{Surrogate}/u);
            assert.ok(chunk.length <= MAX_REQUEST_CHARS);
            assert.equal(text.slice(start, start + chunk.length), chunk);
            if (start) assert.ok(covered - start >= WINDOW_OVERLAP_CHARS);
            covered = start + chunk.length;
        }
        assert.equal(covered, text.length);
    }
});
