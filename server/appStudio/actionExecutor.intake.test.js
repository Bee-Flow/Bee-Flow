'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const ai = require('./aiRuntime');
const db = require('../stores/studioAppDbStore');
const actionExecutor = require('./actionExecutor');

test('project intake drafts in the sandbox, checks the quote and leaves writing to the review form', {
    skip: !require('../automation/codeSandbox').isAvailable() && 'isolated-vm is not installed here',
}, async (t) => {
    const { actions } = require('./templates/projectDesk/actions.mts');
    const [generate, verify, review] = actions.act_pdintake.steps;
    assert.deepEqual(actions.act_pdintake.steps.map(s => s.kind), ['ai_generate', 'code', 'navigate']);
    assert.deepEqual(Object.keys(review.params), ['review'], 'no customer text in the screen link');
    const app = { id: 'app_test', userId: 'owner', organizationId: null };
    const model = { modelVersion: 1, tables: [], roles: [] };
    const ctx = extra => ({ viewerId: app.userId, role: 'owner', viewer: { id: app.userId }, ...extra });
    const formValues = { message: 'Kapotte deur in de werkplaats.' };
    const structured = { title: ' Deur herstellen ', description: 'x'.repeat(4100), priority: 'Hoog', evidence: 'Kapotte deur', other: true };
    t.mock.method(ai, 'resolveOwnerModel', async () => ({ modelId: 'test', options: {}, tierName: 'standard' }));
    const generateReply = t.mock.method(ai, 'runStructuredWithTools', async () => ({ structured }));
    const write = t.mock.method(db, 'exec', () => assert.fail('an intake cannot write'));
    const batch = t.mock.method(db, 'batch', () => assert.fail('an intake cannot write'));
    const generated = await actionExecutor.executeDataStep(app, model, generate, ctx({ formValues }));
    assert.equal(generated.ok, true);
    assert.ok(generateReply.mock.calls[0].arguments[2].user.includes(formValues.message));
    assert.equal(generateReply.mock.callCount(), 1);
    assert.equal('other' in generated.result, false);
    const check = (analysis) => actionExecutor.executeDataStep(app, model, verify, ctx({ formValues, vars: { analysis } }));
    const good = await check(generated.result);
    assert.equal(good.ok, true);
    assert.deepEqual(good.result, { title: 'Deur herstellen', description: 'x'.repeat(4000), priority: 'Hoog', evidence: 'Kapotte deur' });
    const bad = await check({ priority: 'Other', evidence: 'Andere melding', title: 'x'.repeat(141) });
    assert.equal(bad.ok, true);
    assert.deepEqual(bad.result, { title: 'x'.repeat(140), description: '', priority: '', evidence: '' });
    assert.equal(write.mock.callCount() + batch.mock.callCount(), 0);
});
