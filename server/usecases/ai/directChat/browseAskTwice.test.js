const test = require('node:test');
const assert = require('node:assert');

const { newBrowseAsk, holdBrowser, roundEnded, namesWebAddress, BROWSER_NOT_STARTED_NOTE } = require('./browseAskTwice.mts');

const browse = { id: 'tc-1', function: { name: 'browse_web', arguments: '{"task":"find the price"}' } };

/** A tool context as the gate reads it, with the events it sent. */
function ctxFor(message, state = newBrowseAsk()) {
    const events = [];
    return { ctx: { browseAsk: state, userMessage: () => message, send: (event, data) => events.push([event, data]) }, events, state };
}

test.afterEach(() => { delete process.env.BROWSE_WEB_ASK_TWICE; });

test('the first browse_web call of a turn starts no browser: an ordinary result with the note, and its early row goes', () => {
    const { ctx, events } = ctxFor('What does a Model 3 cost?');
    const held = holdBrowser(browse, 'browse_web', ctx);
    assert.deepStrictEqual(held._toolResult, { started: false, note: BROWSER_NOT_STARTED_NOTE });
    assert.strictEqual(held._toolName, 'browse_web');
    assert.strictEqual(held.role, 'tool');
    assert.strictEqual(held.tool_call_id, 'tc-1');
    assert.deepStrictEqual(JSON.parse(held.content), { started: false, note: BROWSER_NOT_STARTED_NOTE });
    // No failure for the brake on failing tools, and no step in the answer: the row of the call being written goes.
    assert.strictEqual('error' in held._toolResult, false);
    assert.deepStrictEqual(events, [['tool_pending_clear', { name: 'browse_web' }]]);
    for (const part of ['30 to 120 seconds', 'read_url', 'call browse_web again']) assert.ok(BROWSER_NOT_STARTED_NOTE.includes(part), part);
});

test('the second ask runs: after the round with the note, browse_web is let through', () => {
    const { ctx, state } = ctxFor('What does a Model 3 cost?');
    assert.ok(holdBrowser(browse, 'browse_web', ctx));
    // Another call in the SAME round is the same ask: it gets the note too.
    assert.ok(holdBrowser({ ...browse, id: 'tc-2' }, 'browse_web', ctx));
    roundEnded(state, []);
    assert.strictEqual(holdBrowser(browse, 'browse_web', ctx), null);
    roundEnded(state, []);
    assert.strictEqual(holdBrowser(browse, 'browse_web', ctx), null);
});

test('a web address in the message starts the browser at once', () => {
    for (const message of ['Open https://example.org/prijzen and read the table', 'kijk op HTTP://example.org', 'see www.example.org']) {
        assert.strictEqual(holdBrowser(browse, 'browse_web', ctxFor(message).ctx), null, message);
    }
    assert.strictEqual(namesWebAddress('what is the http status of a redirect?'), false);
    assert.strictEqual(namesWebAddress(null), false);
});

test('after a read_url that failed, or that pointed at the browser itself, the browser starts at once', () => {
    const failed = ctxFor('What does a Model 3 cost?');
    roundEnded(failed.state, [{ _toolName: 'read_url', _toolResult: '{"error":"The page did not respond within 12 seconds."}' }]);
    assert.strictEqual(holdBrowser(browse, 'browse_web', failed.ctx), null);

    const thin = ctxFor('What does a Model 3 cost?');
    roundEnded(thin.state, [{ _toolName: 'read_url', _toolResult: JSON.stringify({ url: 'https://example.org', text: '', note: 'Very little text: the page may be rendered by JavaScript; try browse_web.' }) }]);
    assert.strictEqual(holdBrowser(browse, 'browse_web', thin.ctx), null);

    // A page that was read, and another tool that failed, change nothing.
    const read = ctxFor('What does a Model 3 cost?');
    roundEnded(read.state, [
        { _toolName: 'read_url', _toolResult: JSON.stringify({ url: 'https://example.org', text: 'A long page.' }) },
        { _toolName: 'agent_search', _toolResult: { error: 'no results' } },
        { role: 'tool', content: '{"error":"refused"}' },
    ]);
    assert.ok(holdBrowser(browse, 'browse_web', read.ctx));
});

test('BROWSE_WEB_ASK_TWICE=0 starts the browser at once; other tools and a turn without the state are never held', () => {
    assert.strictEqual(holdBrowser(browse, 'read_url', ctxFor('hi').ctx), null);
    assert.strictEqual(holdBrowser(browse, 'browse_web', { send: () => {} }), null);
    process.env.BROWSE_WEB_ASK_TWICE = '0';
    const { ctx, events } = ctxFor('What does a Model 3 cost?');
    assert.strictEqual(holdBrowser(browse, 'browse_web', ctx), null);
    assert.deepStrictEqual(events, []);
});
