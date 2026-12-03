'use strict';
/**
 * Auto never starts the Flow step pipeline in a conversation that is under way
 * (usecases/ai/directChat/sessionBootstrapRule.mts): a request for a picture in the middle of work
 * on a deck got a "Task Execution" step box and no answer.
 *
 * Run: cd server && node --test usecases/ai/directChat/sessionBootstrapRule.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { shouldBootstrapSessionSkills } = require('./sessionBootstrapRule.mts');

const base = { isStandardTier: true, sessionSkills: 0, autoSelected: true, hadEarlierMessages: false };

test('a fresh Flow conversation starts its steps; Auto picking Flow mid-conversation does not', () => {
    assert.equal(shouldBootstrapSessionSkills(base), true);
    assert.equal(shouldBootstrapSessionSkills({ ...base, hadEarlierMessages: true }), false);
    assert.equal(shouldBootstrapSessionSkills({ ...base, autoSelected: false, hadEarlierMessages: true }), true, 'chosen by the person');
    assert.equal(shouldBootstrapSessionSkills({ ...base, sessionSkills: 2 }), false, 'already has steps');
    assert.equal(shouldBootstrapSessionSkills({ ...base, isStandardTier: false }), false);
});

test('Auto never starts the steps for a turn that works on a file, also on the first message (G5)', () => {
    const { turnWorksOnFile } = require('./sessionBootstrapRule.mts');
    const first = { ...base, worksOnFile: turnWorksOnFile({ attachments: [{ name: 'Geschiedenis-van-AI.pptx' }] }) };
    assert.equal(shouldBootstrapSessionSkills(first), false, 'a first message with a deck');
    assert.equal(shouldBootstrapSessionSkills({ ...base, worksOnFile: turnWorksOnFile({ fileSelection: { name: 'a.xlsx', items: ['A1'] } }) }), false);
    assert.equal(shouldBootstrapSessionSkills({ ...base, worksOnFile: turnWorksOnFile({ hasOfficeFile: true }) }), false);
    assert.equal(shouldBootstrapSessionSkills({ ...base, worksOnFile: turnWorksOnFile({}) }), true, 'a first message without files still starts them');
    assert.equal(shouldBootstrapSessionSkills({ ...base, autoSelected: false, worksOnFile: true }), true, 'chosen by the person');
});
