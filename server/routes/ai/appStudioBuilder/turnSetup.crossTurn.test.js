/**
 * What a builder turn starts from (routes/ai/appStudioBuilder/turnSetup.js): the app's name and
 * description as the person chose them, the screen rule a plan they approved has answered, and
 * the person's own words for the naming rule.
 *
 * Run: cd server && node --test routes/ai/appStudioBuilder/turnSetup.crossTurn.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const studioAppStore = require('../../../stores/studioAppStore');
const { loadDraftWrap, attachCrossTurnState } = require('./turnSetup');
const { emptyDefinition } = require('../../../appStudio/componentSpecs');
const { cardMetaKey } = require('../../../appStudio/builderTools/cardMeta.mts');

/** @type {{ app: Record<string, unknown> | null }} */
const store = { app: null };
// The store's reads, answered from `store` for these tests and put back after.
const STORE_READS = {
    getStudioApp: async () => store.app,
    canWriteStudioApp: () => true,
    getBuilderSession: async () => null,
};
const originals = Object.fromEntries(Object.keys(STORE_READS).map((k) => [k, studioAppStore[k]]));
Object.assign(studioAppStore, STORE_READS);
test.after(() => { Object.assign(studioAppStore, originals); });

const req = { session: { user: { organizationId: null } } };

test('a renamed app: the turn starts from the name and description on its card, not the older copy in the definition', async () => {
    const def = emptyDefinition('Asset inventory');
    def.meta.description = 'Track the assets of the company.';
    store.app = { id: 'app_1', userId: 'u1', name: 'Mijn inventaris', description: 'Alles wat we bezitten.', definition: def, definitionVersion: 4 };
    const { draftWrap } = await loadDraftWrap(req, { userId: 'u1', requestedAppId: 'app_1' });
    assert.equal(draftWrap.def.meta.name, 'Mijn inventaris');
    assert.equal(draftWrap.def.meta.description, 'Alles wat we bezitten.');
    // The card is written again only when this turn changes the meta.
    assert.equal(draftWrap._syncedMetaKey, cardMetaKey(draftWrap.def.meta));
});

test('an app renamed while its definition still says "Untitled app" starts from the card name', async () => {
    store.app = { id: 'app_2', userId: 'u1', name: 'A: Uren per klant', description: '', definition: emptyDefinition('Untitled app'), definitionVersion: 1 };
    const { draftWrap } = await loadDraftWrap(req, { userId: 'u1', requestedAppId: 'app_2' });
    assert.equal(draftWrap.def.meta.name, 'A: Uren per klant');
});

test('a plan the person approved answers the brief\'s screen words; this turn\'s own words still bind', () => {
    const brief = 'Alles op één scherm: uren invoeren en een overzicht per klant.';
    const history = [{ role: 'user', content: brief }];
    const fresh = { def: emptyDefinition() };
    attachCrossTurnState(fresh, { priorSnapshot: { messages: history }, message: null });
    assert.equal(fresh._screenConstraint && fresh._screenConstraint.screens, 1, 'without a plan the brief binds');

    const approved = { def: emptyDefinition() };
    attachCrossTurnState(approved, { priorSnapshot: { messages: history }, message: null, planApproved: true });
    assert.equal(approved._screenConstraint, null);

    const asked = { def: emptyDefinition() };
    attachCrossTurnState(asked, { priorSnapshot: { messages: history }, message: 'Houd het bij één scherm.', planApproved: true });
    assert.equal(asked._screenConstraint && asked._screenConstraint.screens, 1);
});

test('the person\'s own words of this turn ride on the draft for the naming rule', () => {
    const wrap = { def: emptyDefinition() };
    attachCrossTurnState(wrap, { priorSnapshot: null, message: 'Maak de kop groter' });
    assert.equal(wrap._personMessage, 'Maak de kop groter');
    const approval = { def: emptyDefinition() };
    attachCrossTurnState(approval, { priorSnapshot: null, message: null, planApproved: true });
    assert.equal(approval._personMessage, null);
});
