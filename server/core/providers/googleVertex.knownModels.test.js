// @typecheck strict
/**
 * The Vertex model list without credentials (and the supplement to the live
 * list) offers no retired ids: Gemini 2.0 passed its shutdown date and the
 * dated 2.5 previews are gone. Gemini 4 and the 3.x line are in.
 *
 * Run: node --test core/providers/googleVertex.knownModels.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert');

delete process.env.GOOGLE_APPLICATION_CREDENTIALS;

const GoogleVertexProvider = require('./googleVertex');

test('the well-known Vertex models are current ids', async () => {
    const models = await new GoogleVertexProvider().listModels('', null, {});
    const ids = models.map((m) => m.id);
    assert.ok(ids.every((id) => !/^gemini-2\.0|-exp$|preview-\d\d-\d\d$/.test(id)), `retired ids: ${ids.join(', ')}`);
    for (const id of ['gemini-4-neon', 'gemini-3.8-flash', 'gemini-3.1-flash-lite']) assert.ok(ids.includes(id), id);
});
