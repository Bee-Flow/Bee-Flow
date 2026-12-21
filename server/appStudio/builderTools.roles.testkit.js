'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

// Exercise the real tool dispatcher and the same draft and store fixtures as the other builder tools.
module.exports = function roleCases({ applyToolCall, dataWrap, resetDataState, dataState }) {
    test('app_set_roles rejects an owner assignment before saving the model or the definition', async () => {
        resetDataState();
        const wrap = dataWrap();
        for (const roleMapping of [{ default: 'owner' }, { byGroup: { staff: 'owner' } }]) {
            const out = await applyToolCall('app_set_roles', { roles: [{ key: 'owner' }], roleMapping }, wrap);
            assert.match(out.error, /roleMapping/);
        }
        assert.strictEqual(dataState.metaByApp.has(wrap.appId), false);
    });

    test('app_set_roles preserves an existing owner label and a null default when mapping a group', async () => {
        resetDataState();
        const wrap = dataWrap();
        const roles = [{ key: 'owner', label: 'Owner' }, { key: 'team', label: 'Team' }];
        wrap.dataModel = { modelVersion: 1, tables: [], roles, roleMapping: { default: null, byGroup: {} } };
        const result = await applyToolCall('app_set_roles', { roles, roleMapping: { byGroup: { staff: 'team' } } }, wrap);
        assert.ok(!result.error, result.error);
        assert.deepStrictEqual(wrap.dataModel.roleMapping, { default: null, byGroup: { staff: 'team' } });
        assert.deepStrictEqual(wrap.dataModel.roles, roles);
        assert.deepStrictEqual(wrap.def.roles[0], { id: 'owner', name: 'Owner' });
    });

    test('app_set_roles writes the data model AND mirrors definition.roles in lockstep', async () => {
        resetDataState();
        const wrap = dataWrap();
        const r = await applyToolCall('app_set_roles', {
            roles: [{ key: 'manager', label: 'Manager' }, { key: 'agent' }],
            roleMapping: { default: 'agent', byGroup: { Sales: 'manager' } },
        }, wrap);
        assert.ok(!r.error, JSON.stringify(r));
        assert.deepStrictEqual(r.roles, ['manager', 'agent']);
        assert.deepStrictEqual(wrap.dataModel.roles, [{ key: 'manager', label: 'Manager' }, { key: 'agent', label: 'agent' }]);
        assert.deepStrictEqual(wrap.dataModel.roleMapping, { default: 'agent', byGroup: { Sales: 'manager' } });
        assert.deepStrictEqual(wrap.def.roles, [{ id: 'manager', name: 'Manager' }, { id: 'agent', name: 'agent' }], 'definition mirror');
        const persisted = dataState.metaByApp.get(wrap.appId).model;
        assert.strictEqual(persisted.roles.length, 2, 'model persisted through the store');

        const badDefault = await applyToolCall('app_set_roles', {
            roles: [{ key: 'viewer' }], roleMapping: { default: 'ghost' },
        }, wrap);
        assert.ok(badDefault.error && /roleMapping.default/.test(badDefault.error));
        const badKey = await applyToolCall('app_set_roles', { roles: [{ key: 'Not Valid' }] }, wrap);
        assert.ok(badKey.error && /snake_case/i.test(badKey.error));
    });
};
