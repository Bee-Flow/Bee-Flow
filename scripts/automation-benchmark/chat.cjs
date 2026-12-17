'use strict';
const { headers } = require('./metrics.cjs');
const { kb } = require('./corpus.cjs');

function check(ok, code) {
    if (!ok) throw Object.assign(new Error('Invalid benchmark response'), { code });
}

async function post(ctx, http, n, path, body) {
    const response = await http.request(n, {
        method: 'POST', path, body: JSON.stringify(body), signal: AbortSignal.timeout(60000),
        headers: { ...headers(ctx, n), 'content-type': 'application/json' },
    });
    if (response.statusCode !== 200) {
        await response.body.dump();
        check(false, 'HTTP_' + response.statusCode);
    }
    return response;
}

async function search(ctx, http, n, term) {
    const start = performance.now();
    const response = await post(ctx, http, n, '/api/kb/search', { query: term, kb_ids: [kb], top_k: 6 });
    const data = await response.body.json();
    check(data.chunks?.some((chunk) => chunk.title === term && chunk.document_id), 'KB_MISSING');
    return performance.now() - start;
}

// A TCP read can split an event or hold several. Ignore heartbeats and
// progress frames. The first non-blank content is what the client can show.
async function readTurn(body, parseSse, term, start) {
    let pending = '', text = '', cited = false, done = false, firstMs;
    const decoder = new TextDecoder();
    for await (const bytes of body) {
        pending += decoder.decode(bytes, { stream: true });
        const frames = pending.split(/\r?\n\r?\n/);
        pending = frames.pop();
        for (const frame of frames) {
            for (const { event, data } of parseSse(frame.replaceAll('\r', ''))) {
                check(event !== 'error', 'CHAT_ERROR');
                if (event === 'content' && typeof data?.text === 'string') {
                    if (firstMs === undefined && data.text.trim()) firstMs = performance.now() - start;
                    text += data.text;
                }
                if (event === 'kb_sources') cited ||= data.sources?.some((s) => s.title === term && s.documentId);
                if (event === 'done') done = true;
            }
        }
    }
    const provider = /Benchmark response after (\d+) ms\./.exec(text);
    check(done && text.includes('Complete.') && provider && firstMs !== undefined, 'CHAT_INCOMPLETE');
    check(!term || cited, 'CITATION_MISSING');
    const providerMs = Number(provider[1]);
    return { firstMs, providerMs, overheadMs: Math.max(0, firstMs - providerMs), totalMs: performance.now() - start };
}

async function chat(ctx, http, n, term) {
    const start = performance.now();
    const response = await post(ctx, http, n, '/ai/chat/direct/stream', {
        message: term || 'Give a brief summary.', modelTier: 'fast',
        knowledgeBaseIds: term ? [kb] : [], webSearchEnabled: false,
        memoryReadEnabled: false, memoryWriteEnabled: false,
    });
    const { parseSse } = ctx.fromServer('./journeys/stubs.testkit');
    return readTurn(response.body, parseSse, term, start);
}

module.exports = { chat, readTurn, search };
