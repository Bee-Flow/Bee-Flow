// @typecheck
/**
 * A clicked bullet binds (integrations/officeEditGuards.mts): one paragraph of a slide's text box picked in the file
 * panel scopes the selection to that paragraph, and office_edit refuses an edit that changes another paragraph of
 * that box. Replay of a persona turn that went wrong, with the calls fed back through the real tool and engine:
 *   - bullet 2 ("Later met buizen") clicked, "maak dit korter": the model shortened bullet 1 → refused, naming the
 *     paragraph; the same change of the clicked bullet goes through;
 *   - the whole box selected (no paragraph): bullet 1 may change, as before;
 *   - the person's message asking for more ("alles") with outsideSelection lets it through, said first.
 *
 * Run: cd server && node --test integrations/officeParagraphScope.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { officeKit } = require('../testUtils/officeToolKit');
const { layoutDeck } = require('../testUtils/ooxmlPptxFixtures');
const { runOoxmlJobInProcess } = require('../core/documents/ooxml/worker.mts');

const DECK = { name: 'Geschiedenis.pptx' };

/** The selection the turn keeps for a click on bullet 2 of s1/3, as the 'pptx.selection' job resolves it. */
async function clickedBullet() {
    const bytes = await layoutDeck();
    const { result } = /** @type {any} */ (await runOoxmlJobInProcess({ handler: 'pptx.selection', buffer: bytes, args: { refs: ['s1/3'], quotes: [{ ref: 's1/3', quote: 'Later  met buizen' }] } }));
    return { bytes, paragraphs: result.paragraphs };
}

async function turnWith(/** @type {Record<string, number[]> | undefined} */ paragraphs, message = 'maak dit korter') {
    const kit = officeKit();
    const upload = kit.upload(DECK.name, await layoutDeck());
    const turn = kit.turn([{ role: 'user', attachments: [upload] }]);
    turn.officeFiles.selection = () => ({ name: DECK.name, version: 1, items: ['s1/3'], roles: { 's1/3': 'body' }, ...(paragraphs ? { paragraphs } : {}) });
    turn.officeFiles.message = () => message;
    return { kit, turn };
}

test('the selection job finds the clicked paragraph of the box', async () => {
    const { paragraphs } = await clickedBullet();
    assert.deepEqual(paragraphs, { 's1/3': [2] });
});

test('replay: bullet 2 clicked, "maak dit korter" → changing bullet 1 is refused with a short reason; the clicked bullet passes', async () => {
    const { paragraphs } = await clickedBullet();
    const { kit, turn } = await turnWith(paragraphs);
    const wrong = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [{ op: 'replace_text', find: 'Rekenen met relais', replace: 'Relais' }] }));
    assert.equal(wrong.stored, false);
    assert.match(wrong.error, /^The person selected paragraph 2 of s1\/3 in Geschiedenis\.pptx\. Outside it: #1 replace_text s1\/3 paragraph 1\./);
    const rewritten = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [{ op: 'set_shape_text', shape: 's1/3', paragraphs: ['Relais', 'Later met buizen'] }] }));
    assert.match(rewritten.error, /Outside it: #1 set_shape_text s1\/3 paragraph 1\./);
    const right = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [{ op: 'replace_text', find: 'Later met buizen', replace: 'Daarna buizen' }] }));
    assert.equal(right.error, undefined, right.error);
    const whole = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [{ op: 'set_shape_text', shape: 's1/3', paragraphs: ['Rekenen met relais', 'Buizen'] }] }));
    assert.equal(whole.error, undefined, whole.error);
});

test('the whole box selected: any of its paragraphs may change, as before', async () => {
    const { kit, turn } = await turnWith(undefined);
    const first = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [{ op: 'replace_text', find: 'Rekenen met relais', replace: 'Relais' }] }));
    assert.equal(first.error, undefined, first.error);
});

test('the message asks for more ("maak alles korter") with outsideSelection: it goes through and is said first', async () => {
    const { paragraphs } = await clickedBullet();
    const { kit, turn } = await turnWith(paragraphs, 'maak alles korter');
    const asked = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [{ op: 'replace_text', find: 'Rekenen met relais', replace: 'Relais' }], outsideSelection: true }));
    assert.equal(asked.error, undefined, asked.error);
    assert.equal(Object.keys(asked)[0], 'note');
});
