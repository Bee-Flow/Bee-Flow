'use strict';

/**
 * The topic `testing`: the four rules, served on request; the full prompt points at it in one
 * line and the small band's prompt says nothing about tests.
 *
 * Run: cd server && node --test appStudio/builderPrompt/testingTopic.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { TESTING_TOPIC } = require('./testingTopic.mts');
const { renderTopic } = require('./catalogTopics.mts');
const { askTopic } = require('./catalogDiet.mts');
const { buildSystemPrompt } = require('../builderPrompt');
const { registryTool } = require('../builderTools/toolRegistry.mts');

test('the topic holds the four rules and names only tools that exist', () => {
    assert.equal(renderTopic('testing'), TESTING_TOPIC);
    for (const rule of ['1. CHARACTERISE FIRST', '2. NEW WORK GETS TESTS', '3. AFTER THE CHANGE', '4. REPORT']) assert.ok(TESTING_TOPIC.includes(rule), rule);
    assert.match(TESTING_TOPIC, /never remove a test, never drop or loosen an expectation/);
    for (const name of TESTING_TOPIC.match(/\bapp_[a-z_]+/g)) assert.ok(registryTool(name), `${name} is a builder tool`);
});

test('one line of the full prompt points at it; the small band gets nothing', () => {
    const full = buildSystemPrompt({ toolset: 'full' });
    assert.equal(full.split(askTopic('testing')).length, 2, 'exactly one reference');
    const core = buildSystemPrompt({ toolset: 'core' });
    assert.ok(!core.includes('topic:testing') && !core.includes('app_run_tests'));
});
