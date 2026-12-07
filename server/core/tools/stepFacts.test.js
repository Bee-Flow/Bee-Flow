const test = require('node:test');
const assert = require('node:assert/strict');
const { stepFacts, restoreStepFacts } = require('./stepFacts.mts');
const { serviceMarkdown } = require('../../integrations/searchServiceAnswer.mts');
const { storedOutcome } = require('./toolOutcome.mts');

const SEARCH = `# Search Results for: "tax rates 2026"
**Mode:** web (cloud) | **Results:** 3 | **Searched:** 2026-12-07

---

### [1. Rates](https://example.org/rates)

Body with a [link](https://example.org/not-a-source).

---

## Sources
[1] [Rates](https://example.org/rates)
[2] [Budget day (summary)](https://news.example.com/a?b=(c))
[3] Untitled

**People also ask:** What changes?

> **IMPORTANT:** Only cite URLs listed above.`;

test('a search keeps the pages its own Sources list names, and nothing from the bodies', () => {
    const facts = stepFacts('agent_search', { query: 'tax rates 2026' }, SEARCH);
    assert.deepEqual(facts.sources, [
        { title: 'Rates', url: 'https://example.org/rates' },
        { title: 'Budget day (summary)', url: 'https://news.example.com/a?b=(c)' },
    ]);
    assert.equal(facts.effect, 'reads');
});

test('the search service answer is read back the same way', () => {
    const markdown = serviceMarkdown({
        query: 'q', modeUsed: 'web', maxTokens: 1000, data: {}, images: new Map(),
        results: [{ title: 'One', url: 'https://one.example/a', content: 'x' }, { title: 'Two', url: 'https://two.example/b', content: 'y' }],
    });
    const facts = stepFacts('agent_search', { query: 'q' }, markdown);
    assert.deepEqual(facts.sources, [{ title: 'One', url: 'https://one.example/a' }, { title: 'Two', url: 'https://two.example/b' }]);
});

test('the sources are capped (CHAT_STEP_SOURCES_MAX, 0 = no cap)', (t) => {
    const many = `# Search Results for: "q"\n\n## Sources\n${Array.from({ length: 14 }, (_, i) => `[${i + 1}] [T${i}](https://e.example/${i})`).join('\n')}\n`;
    assert.equal(stepFacts('agent_search', {}, many).sources.length, 10);
    process.env.CHAT_STEP_SOURCES_MAX = '0';
    t.after(() => { delete process.env.CHAT_STEP_SOURCES_MAX; });
    assert.equal(stepFacts('agent_search', {}, many).sources.length, 14);
});

test('a page read keeps the address it was asked for; only http(s) addresses are sources', () => {
    assert.deepEqual(stepFacts('read_url', { url: 'https://example.org/page' }, { title: 'A page', content: '...' }).sources, [{ title: 'A page', url: 'https://example.org/page' }]);
    assert.equal(stepFacts('read_url', { url: 'javascript:alert(1)' }, 'text').sources, undefined);
    assert.equal(stepFacts('agent_search', {}, '# Search Results for: "q"\n\n## Sources\n[1] [X](file:///etc/passwd)\n').sources, undefined);
});

test('a failed step has no sources and no summary', () => {
    assert.deepEqual(stepFacts('read_url', { url: 'https://example.org/page' }, { error: 'timeout' }, true), { effect: 'reads' });
});

test('markdown that is not a search answer names no sources', () => {
    assert.equal(stepFacts('nextcloud_read_file', {}, 'Notes\n## Sources\n[1] [X](https://x.example)\n').sources, undefined);
});

test('the summary keeps the first names of what a result listed, and the count', () => {
    const result = { files: Array.from({ length: 8 }, (_, i) => ({ name: `File ${i}.pdf`, size: i })) };
    assert.deepEqual(stepFacts('nextcloud_list_files', {}, result).summary, { items: ['File 0.pdf', 'File 1.pdf', 'File 2.pdf', 'File 3.pdf', 'File 4.pdf'], total: 8 });
    assert.equal(stepFacts('nextcloud_list_files', {}, { files: [{ id: 1 }] }).summary, undefined);
    assert.equal(stepFacts('nextcloud_list_files', {}, { ok: true }).summary, undefined);
});

test('a long name is cut', () => {
    const { summary } = stepFacts('x', {}, [{ title: 'a'.repeat(500) }]);
    assert.equal(summary.items[0].length, 120);
});

test('the effect is said only for a tool the side-effect map lists: an unknown tool is neither a read nor a write', () => {
    assert.equal(stepFacts('nextcloud_list_files', {}, {}).effect, 'reads');
    assert.equal(stepFacts('nextcloud_upload_file', {}, {}).effect, 'writes');
    assert.equal(stepFacts('gmail_compose', {}, {}).effect, 'sends');
    assert.equal(stepFacts('mcp_some_server_do_thing', {}, {}).effect, undefined);
    assert.equal(stepFacts(undefined, {}, {}).effect, undefined);
});

test('the token restore runs over stored titles, addresses and names', () => {
    const row = { sources: [{ title: 'About [person_1]', url: 'https://example.org/[person_1]' }], summary: { items: ['[person_1].docx'], total: 1 } };
    restoreStepFacts(row, (text) => text.split('[person_1]').join('Ada'));
    assert.deepEqual(row, { sources: [{ title: 'About Ada', url: 'https://example.org/Ada' }], summary: { items: ['Ada.docx'], total: 1 } });
});

test('the stored row carries the facts next to the preview and the verdict', () => {
    const row = storedOutcome(SEARCH, { name: 'agent_search', args: { query: 'q' } });
    assert.equal(row.resultPreview.length, 200);
    assert.equal(row.sources.length, 2);
    assert.equal(row.effect, 'reads');
    const failed = storedOutcome({ error: 'no' }, { name: 'read_url', args: { url: 'https://example.org' } });
    assert.equal(failed.failed, true);
    assert.equal(failed.sources, undefined);
    assert.deepEqual(Object.keys(storedOutcome('plain')), ['resultPreview']);
});
