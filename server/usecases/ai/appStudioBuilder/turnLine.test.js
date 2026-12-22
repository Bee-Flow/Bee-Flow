/**
 * The lines the builder's server writes into the chat itself (turnLine.mts): said in the person's
 * language, and kept in the reply the snapshot saves, so a Dutch reader does not get an English
 * sentence glued under a Dutch reply, and a reload shows the same chat.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test usecases/ai/appStudioBuilder/turnLine.test.js
 */

'use strict';

// Translation fixtures do not need a Redis subscriber.
delete process.env.REDIS_URL;

const test = require('node:test');
const assert = require('node:assert/strict');
const { sayTurnLine, sendTurnLine, repeatedStopLine } = require('./turnLine.mts');
const { assistantEntry } = require('./turnRecord.mts');
const nl = require('../../../i18n/defaults/nl/studio_builder_lines.json');

const SAVED = { key: 'studio_builder_lines.saved' };

test('an English reader gets the English line; any other language goes through the catalogue', async () => {
    assert.equal(await sayTurnLine('en-GB', SAVED), 'The app validates — saved as it stands. Tell me what to adjust next.');
    const asked = [];
    const dutch = await sayTurnLine('nl-NL', SAVED, () => async (locale, key) => { asked.push([locale, key]); return nl.translations[key]; });
    assert.deepEqual(asked, [['nl-NL', 'studio_builder_lines.saved']]);
    assert.equal(dutch, 'De app is in orde en opgeslagen zoals hij nu is. Zeg wat ik hierna moet aanpassen.');
});

test('a refusal that carries its key reads in the person\'s language on the step row; any other result has none', async () => {
    const { refusalInPersonLanguage } = require('./turnLine.mts');
    const { ownerOnlyRefusal } = require('../../../appStudio/builderTools/builderTurnRights.mts');
    const dutch = { 'studio_builders.owner_only': 'Alleen de eigenaar van deze app kan dat.' };
    assert.equal(await refusalInPersonLanguage(ownerOnlyRefusal(), 'nl', () => async (_l, k) => dutch[k]), 'Alleen de eigenaar van deze app kan dat.');
    assert.equal(await refusalInPersonLanguage(ownerOnlyRefusal(), 'en'), 'Only the owner of this app can do that.');
    assert.equal(await refusalInPersonLanguage({ error: 'Plain refusal' }, 'nl'), null);
    assert.equal(await refusalInPersonLanguage({ ok: true }, 'nl'), null);
});

test('a screen the person\'s screen count refused reads as one sentence in their language on the step row', async () => {
    const { refusalInPersonLanguage } = require('./turnLine.mts');
    const { applyAddScreen } = require('../../../appStudio/builderTools/definitionTools/screens');
    const { emptyDefinition } = require('../../../appStudio/componentSpecs');
    const { deriveScreenConstraints } = require('../../../core/llm/screenConstraints');
    const def = emptyDefinition('Uren');
    def.screens[0].name = 'Uren';
    const refused = applyAddScreen({ def, _screenConstraint: deriveScreenConstraints('Alles op één scherm.') }, { name: 'Overzicht' });
    assert.ok(refused.error, 'the second screen is refused');
    const said = await refusalInPersonLanguage(refused, 'nl', () => async (_l, k, vars) => nl.translations[k].replace('{n}', String(vars.n)));
    assert.equal(said, 'Geen scherm toegevoegd: je vroeg om één scherm, dus de inhoud komt op dat scherm.');
    assert.equal(await refusalInPersonLanguage(refused, 'en'), 'No screen added: you asked for one screen, so its content goes on that screen.');
});

test('a line is sent to the chat and kept in the saved reply, as its own paragraph', async () => {
    const sent = [];
    const proseParts = ['Done: the form saves the order.'];
    await sendTurnLine((event, data) => sent.push([event, data]), proseParts, 'en', SAVED);
    assert.deepEqual(sent, [['message', { content: 'The app validates — saved as it stands. Tell me what to adjust next.' }]]);
    assert.equal(assistantEntry(proseParts, {}, null, {}).content, 'Done: the form saves the order.\n\nThe app validates — saved as it stands. Tell me what to adjust next.');
});

test('the repeated-refusal line carries its values, and its English reads as before', async () => {
    const stop = { name: 'app_upsert_table', streak: 3, error: 'no such field' };
    const line = repeatedStopLine(stop);
    assert.equal(line.key, 'studio_builder_lines.repeated_streak');
    assert.equal(line.vars.count, 3);
    assert.match(await sayTurnLine('en', line), /^I tried .+ 3 times in a row and the builder refused each one \(last reason: no such field\)\./);
    const added = repeatedStopLine({ name: 'app_add_components', error: '', alreadyAdded: { added: [{ type: 'chart', id: 'cmp_1' }] } });
    assert.match(await sayTurnLine('en', added), /they are in the app once \(chart cmp_1\)/);
});

test('reports only blocked previews, once per limit, without echoing browser data', async () => {
    const { reportPreviewBlock } = require('./turnLine.mts');
    const { TURN_RENDERS_SPENT } = require('../../../appStudio/screenRenderer.mts');
    const turn = {};
    const sent = [];
    const ctx = { locale: 'en', proseParts: [], send: (event, data) => sent.push([event, data.content]) };
    await reportPreviewBlock(turn, ctx, 'app_screenshot', { _screenshotDataUrl: 'image' });
    await reportPreviewBlock(turn, ctx, 'app_get_draft', { content: TURN_RENDERS_SPENT });
    assert.equal(sent.length, 0);
    await reportPreviewBlock(turn, ctx, 'app_screenshot', { content: 'private diagnostic' });
    await reportPreviewBlock(turn, ctx, 'app_screenshot', { previewReserved: true });
    await reportPreviewBlock(turn, ctx, 'app_code_render', { content: TURN_RENDERS_SPENT });
    await reportPreviewBlock(turn, ctx, 'app_screenshot', { content: TURN_RENDERS_SPENT });
    assert.equal(sent.length, 3);
    assert.deepEqual(sent, ctx.proseParts.map(line => ['message', line]));
    assert.match(sent[0][1], /couldn’t open/);
    assert.match(sent[1][1], /last preview/);
    assert.match(sent[2][1], /preview limit/);
    assert.doesNotMatch(JSON.stringify(sent), /private diagnostic|app_code_render/);
});
