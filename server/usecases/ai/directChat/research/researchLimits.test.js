/**
 * The limits and role tiers of an Investigate run, read from the environment (./researchLimits.mts).
 *
 * Run: cd server && node --test usecases/ai/directChat/research/researchLimits.test.js
 */

'use strict';

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { researchLimits, unlimited, HARD_STOP_GRACE_MS } = require('./researchLimits.mts');

const NAMES = [
    'RESEARCH_MAX_STEPS', 'RESEARCH_PARALLEL', 'RESEARCH_REVIEW', 'RESEARCH_CLARIFY', 'RESEARCH_MAX_MINUTES',
    'RESEARCH_TIER_PLANNER', 'RESEARCH_TIER_ANALYSIS', 'RESEARCH_TIER_WRITER_COMPLEX', 'RESEARCH_TIER_WRITER_LIGHT',
];
const saved = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));
afterEach(() => {
    for (const n of NAMES) {
        if (saved[n] === undefined) delete process.env[n];
        else process.env[n] = saved[n];
    }
});

test('the defaults', () => {
    for (const n of NAMES) delete process.env[n];
    const l = researchLimits();
    assert.equal(l.maxSteps, 5);
    assert.equal(l.parallel, 3);
    assert.equal(l.workerRounds, 6);
    assert.equal(l.callsPerRound, 4);
    assert.equal(l.review, true);
    assert.equal(l.followUpSteps, 2);
    assert.equal(l.maxMinutes, 10);
    assert.equal(l.maxTokens, 1_500_000);
    assert.equal(l.concurrentPerUser, 2);
    assert.equal(l.clarify, true);
    assert.equal(l.hardStopGraceMs, HARD_STOP_GRACE_MS);
    assert.deepEqual(l.tiers, {
        planner: 'fast', reviewer: 'fast', lookup: 'fast', analysis: 'thinking',
        writer: 'thinking', writerComplex: 'deep_thinking', writerLight: 'fast',
    });
});

test('0 is unlimited and invalid values fall back to the default', () => {
    process.env.RESEARCH_MAX_STEPS = '0';
    process.env.RESEARCH_PARALLEL = 'lots';
    process.env.RESEARCH_MAX_MINUTES = '-3';
    const l = researchLimits();
    assert.equal(l.maxSteps, 0);
    assert.ok(unlimited(l.maxSteps));
    assert.equal(l.parallel, 3);
    assert.equal(l.maxMinutes, 10);
});

test('the review and clarify switches', () => {
    process.env.RESEARCH_REVIEW = '0';
    process.env.RESEARCH_CLARIFY = '0';
    const off = researchLimits();
    assert.equal(off.review, false);
    assert.equal(off.clarify, false);
    process.env.RESEARCH_REVIEW = '1';
    process.env.RESEARCH_CLARIFY = '';
    const on = researchLimits();
    assert.equal(on.review, true);
    assert.equal(on.clarify, true);
});

test('a role tier is trimmed, and empty means the default', () => {
    process.env.RESEARCH_TIER_PLANNER = '  thinking  ';
    process.env.RESEARCH_TIER_ANALYSIS = '   ';
    process.env.RESEARCH_TIER_WRITER_COMPLEX = 'pro';
    process.env.RESEARCH_TIER_WRITER_LIGHT = 'custom:legal';
    const { tiers } = researchLimits();
    assert.equal(tiers.planner, 'thinking');
    assert.equal(tiers.analysis, 'thinking');
    assert.equal(tiers.writerComplex, 'pro');
    assert.equal(tiers.writerLight, 'custom:legal');
});
