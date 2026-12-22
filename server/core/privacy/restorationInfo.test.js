'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { restorationInfo } = require('./restorationInfo.mts');
const { synthesiseTokenisationInfo } = require('../agentRuntime/assistantMessageExtras');
const { resolveTokenisationInfo } = require('../../usecases/ai/directChat/finalizeRows');
const { buildPrivacyPanel } = require('../../routes/ai/notebookChat/finalize');

const vault = { '[person_1]': 'Synthetic Person', '[email_1]': 'old@example.org' };
const replaced = new Map([['[person_1]', { value: vault['[person_1]'], count: 2 }]]);
const ut = { getReplacedTokens: () => replaced };

const surfaces = {
    direct: (shield, send) => resolveTokenisationInfo({ _streamUntok: ut, orgShield: shield, modelId: 'local', send }),
    agent: (shield, onEvent) => synthesiseTokenisationInfo({ ut, shield, modelToUse: 'local', onEvent }, {}),
    notebook: (shield, send) => buildPrivacyPanel({ _untok: ut, shield, modelId: 'local', notebookId: 'nb', send }),
};

for (const [name, run] of Object.entries(surfaces)) {
    test(`${name}: live and persisted follow-up panels respect the current raw data setting`, () => {
        for (const showRawPayload of [undefined, false, true]) {
            const sent = [];
            const info = run({ enabled: true, showRawPayload }, (type, payload) => sent.push([type, payload]));
            assert.deepEqual(sent, [['tokenisation_info', info]]);
            assert.equal(info.count, 2);
            assert.deepEqual(info.categories, ['person']);
            if (showRawPayload) assert.deepEqual(info.tokenMap, { '[person_1]': vault['[person_1]'] });
            else {
                assert.equal('tokenMap' in info, false);
                assert.ok(!JSON.stringify(info).includes('Synthetic Person'));
            }
        }
        assert.equal(run(null, () => assert.fail('inactive product must not announce itself')), null);
    });
}

test('a conversation with old placeholders sends no values or raw mappings when this reply restored none', () => {
    const info = restorationInfo({ shield: { enabled: true, showRawPayload: true }, getVault: () => vault });
    assert.equal(info.source, 'conversation_vault');
    assert.equal(info.count, 2);
    assert.deepEqual(info.categories, ['person', 'email']);
    assert.equal('tokenMap' in info, false);
    assert.ok(!JSON.stringify(info).includes(vault['[email_1]']));
});

test('the panel never reads a vault for an inactive product or a reply with restored values', () => {
    const getVault = () => assert.fail('unexpected vault lookup');
    assert.equal(restorationInfo({ getVault, shield: { enabled: false, showRawPayload: true } }), null);
    assert.deepEqual(restorationInfo({ getVault, shield: { enabled: true, showRawPayload: true }, replaced }).tokenMap,
        { '[person_1]': vault['[person_1]'] });
    assert.equal(restorationInfo({ getVault: () => ({}), shield: { enabled: true } }), null);
});
