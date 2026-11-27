// @typecheck
/**
 * What the agent turn route sends when a turn fails (./turnErrorPayload.mts):
 * the member's reason with a reference, and a turn without a provider recorded
 * on the organisation's health page, as a plain chat records it.
 *
 * Run: cd server && node --test usecases/agents/turnErrorPayload.test.js
 */
'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const { agentTurnErrorPayload } = require('./turnErrorPayload.mts');
const { HttpError } = require('../../core/http/errors');

const TEXT = 'No AI provider is available for this model. Ask an administrator to check the model configuration.';

test('no provider: the plain-chat sentence with a reference, and a health problem for the turn\'s organisation', () => {
    /** @type {{ code: string, opts: any }[]} */
    const problems = [];
    const req = { id: 'req-7' };
    const payload = agentTurnErrorPayload(new HttpError(400, 'provider_unavailable', TEXT, { modelId: 'model-x' }), { req, orgId: 'org-1' }, {
        problem: (code, opts) => { problems.push({ code, opts }); },
    });
    assert.deepStrictEqual(payload, { error: TEXT, errorType: 'permanent', correlationId: 'req-7', code: 'provider_unavailable' });
    assert.deepStrictEqual(problems.map((p) => [p.code, p.opts.orgId, p.opts.source, p.opts.meta]), [
        ['chat.provider_config_failed', 'org-1', 'agentChat', { modelId: 'model-x' }],
    ]);
});

test('any other failure: the fixed wording with a reference, and no health problem', () => {
    let recorded = false;
    const payload = agentTurnErrorPayload(new Error('connect ECONNREFUSED 10.0.0.1:5432'), { req: { id: 'req-8' }, orgId: 'org-1' }, {
        problem: () => { recorded = true; },
    });
    assert.strictEqual(payload.error, 'An unexpected error occurred');
    assert.strictEqual(payload.correlationId, 'req-8');
    assert.strictEqual(recorded, false);
});
