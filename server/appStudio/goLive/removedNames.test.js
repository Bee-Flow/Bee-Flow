'use strict';

/**
 * Removed names (goLive/removedNames.mts): a table, field, role, screen, action, public address or
 * webhook address that existed at the last publication disappears only with a reason.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/removedNames.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { namesOf, removedNames, withoutReason, removedText, removedSaid } = require('./removedNames.mts');
const { nameBook } = require('./names.mts');
const { sampleDef, sampleModel, variant } = require('./goLive.testkit');

const before = () => {
    const def = sampleDef();
    def.triggers = [{ id: 'trg_hook', kind: 'webhook', actionId: 'act_intake' }];
    return namesOf(def, sampleModel());
};

test('every kind of name that disappears is found, a field of a removed table only once', () => {
    const v = variant((d, m) => {
        m.tables[0].fields = m.tables[0].fields.filter((f) => f.key !== 'note');
        m.roles = m.roles.filter((r) => r.key !== 'manager');
        delete m.roleMapping.byGroup.g_mgr;
        d.screens = d.screens.filter((s) => s.id !== 'scr_admin');
        delete d.actions.act_approve;
        delete d.publicAccess;
    });
    const gone = removedNames(before(), namesOf(v.def, v.model)).map((n) => `${n.kind}:${n.name}`).sort();
    assert.deepEqual(gone, ['action:act_approve', 'field:orders.note', 'publicUrl:public', 'role:manager', 'screen:scr_admin', 'webhook:trg_hook']);

    const noTable = variant((_d, m) => { m.tables = []; });
    assert.deepEqual(removedNames(namesOf(sampleDef(), sampleModel()), namesOf(noTable.def, noTable.model)).map((n) => n.kind), ['table']);
});

test('a name with a reason passes; one without stays', () => {
    const removed = [{ kind: 'field', name: 'orders.note' }, { kind: 'screen', name: 'scr_admin' }];
    const left = withoutReason(removed, [{ kind: 'field', name: 'orders.note', reason: 'Notes moved to the comments table.' }, { kind: 'screen', name: 'scr_admin', reason: '  ' }]);
    assert.deepEqual(left, [{ kind: 'screen', name: 'scr_admin' }]);
    // The sentence names the screen by the name a person gave it, never by its id.
    assert.equal(removedSaid(left[0], nameBook(sampleDef(), sampleModel())).text, 'Gone since the last publication: the screen “Admin”.');
    assert.doesNotMatch(removedText(left[0]), /scr_admin/);
});
