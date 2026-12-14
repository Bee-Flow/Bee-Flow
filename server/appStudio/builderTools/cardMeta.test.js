/**
 * The app's name and description belong to the person (./cardMeta.mts): app_set_meta in a chat
 * turn changes them only on an unnamed app or when the person asks, and a save writes the card
 * only when the draft's meta changed after it was loaded.
 *
 * Run: cd server && node --test appStudio/builderTools/cardMeta.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { emptyDefinition } = require('../componentSpecs');
const { applySetMeta } = require('./definitionTools/metaTheme');
const { adoptCardMeta, asksForAppMeta, metaWriteAllowed, cardMetaKey } = require('./cardMeta.mts');

test('the card\'s name and description win over an older copy in the definition', () => {
    const def = emptyDefinition('Asset inventory');
    def.meta.description = 'Track assets.';
    const out = adoptCardMeta(def, { name: 'Mijn inventaris', description: 'Alles wat we bezitten.' });
    assert.equal(out.meta.name, 'Mijn inventaris');
    assert.equal(out.meta.description, 'Alles wat we bezitten.');
    assert.equal(def.meta.name, 'Asset inventory', 'the loaded definition is not changed in place');
    // An empty card value keeps the definition's own; nothing to change is the same object.
    assert.equal(adoptCardMeta(def, { name: 'Asset inventory', description: '' }), def);
});

test('only words about the app\'s own name or description count as asking for them', () => {
    for (const ask of [
        'Noem de app "Urenboek"', 'Hernoem de app naar Urenboek', 'Geef de app een andere naam',
        'De naam van de app moet Urenboek zijn', 'Pas de appnaam aan', 'Rename the app to Hours',
        'Give the app a new name', 'Change the app description', 'De app moet heten: Urenboek',
    ]) assert.equal(asksForAppMeta(ask), true, ask);
    for (const other of [
        'Noem de knop "Formulier leegmaken".', 'Voeg een kolom naam toe aan de klanten',
        'Maak de kop groter', 'Bouw het goedgekeurde plan', '',
    ]) assert.equal(asksForAppMeta(other), false, other);
    assert.equal(metaWriteAllowed('Untitled app', 'Maak de kop groter'), true, 'an unnamed app is named on its build');
    assert.equal(metaWriteAllowed('Urenregistratie', undefined), true, 'outside a chat turn the caller states its own intent');
});

test('app_set_meta in a chat turn keeps the name and description the person chose', () => {
    const wrap = { def: emptyDefinition('A: Uren per klant'), _personMessage: 'Voeg een vinkje Facturabel toe' };
    wrap.def.meta.description = 'Onze uren';
    const out = applySetMeta(wrap, { name: 'Urenregistratie', description: 'Een rustig urenboek', icon: 'Clock' });
    assert.equal(wrap.def.meta.name, 'A: Uren per klant');
    assert.equal(wrap.def.meta.description, 'Onze uren');
    assert.equal(wrap.def.meta.icon, 'Clock', 'the icon is no part of the rule');
    assert.ok(out._hints.some((h) => /stayed as the person chose/.test(h)));
});

test('app_set_meta names an app that is still "Untitled app", and renames one when the person asks', () => {
    const first = { def: emptyDefinition('Untitled app'), _personMessage: null };
    applySetMeta(first, { name: 'Urenregistratie', description: 'Uren per klant' });
    assert.equal(first.def.meta.name, 'Urenregistratie');
    const asked = { def: emptyDefinition('A: Uren per klant'), _personMessage: 'Noem de app Urenboek' };
    applySetMeta(asked, { name: 'Urenboek' });
    assert.equal(asked.def.meta.name, 'Urenboek');
});

test('a save writes the card only when the meta changed after the draft was loaded', async () => {
    const studioAppStore = require('../../stores/studioAppStore');
    const calls = [];
    const orig = { update: studioAppStore.updateStudioApp, save: studioAppStore.saveDefinition };
    studioAppStore.updateStudioApp = async (id, updates) => { calls.push(updates); return {}; };
    studioAppStore.saveDefinition = async (_id, _u, def) => ({ ok: true, version: 2, definition: def });
    try {
        const { persistDraft } = require('./persistence');
        // Loaded with the card's name: a save that did not touch the meta leaves the card alone.
        const def = adoptCardMeta(emptyDefinition('Asset inventory'), { name: 'Mijn inventaris' });
        const wrap = { userId: 'u1', appId: 'app_1', version: 1, def, _syncedMetaKey: cardMetaKey(def.meta) };
        assert.equal((await persistDraft(wrap)).ok, true);
        assert.deepEqual(calls, []);
        // A rename the person asked for is written.
        wrap._personMessage = 'Noem de app Inventaris 2027';
        applySetMeta(wrap, { name: 'Inventaris 2027' });
        await persistDraft(wrap);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].name, 'Inventaris 2027');
    } finally {
        studioAppStore.updateStudioApp = orig.update;
        studioAppStore.saveDefinition = orig.save;
    }
});
