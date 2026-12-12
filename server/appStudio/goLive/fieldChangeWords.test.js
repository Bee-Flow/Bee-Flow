'use strict';

/**
 * The words of the safe field change (./fieldChangeWords.mts): the finish step says how long the old
 * field's values are kept, one day as one.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/fieldChangeWords.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { stepsOf } = require('./fieldChangeWords.mts');

const input = (keepDays) => ({
    field: 'Amount', newField: 'Amount (new)', newType: 'number', computed: false,
    counts: { rows: 3, values: 3, fit: 3, wontFit: 0, places: 1 },
    rules: { required: false, unique: false }, watchHours: 0, keepDays,
});
const finish = (keepDays) => stepsOf(input(keepDays)).find((s) => s.key === 'finish');

test('the finish keeps the values for some days, for one day, or until the app is removed', () => {
    assert.equal(finish(30).msg.key, 'studio_tests.fc_step_finish');
    assert.match(finish(30).text, /for 30 days/);
    assert.equal(finish(1).msg.key, 'studio_tests.fc_step_finish_one');
    assert.match(finish(1).text, /for 1 day in/);
    assert.equal(finish(0).msg.key, 'studio_tests.fc_step_finish_kept');
});

test('the publication step says the watch in hours, and below one hour in minutes', () => {
    const publish = (watchHours) => stepsOf({ ...input(30), watchHours }).find((s) => s.key === 'publish');
    assert.match(publish(24).text, /For 24 hours after that/);
    assert.equal(publish(0.5).msg.key, 'studio_tests.fc_step_publish_watch_minutes');
    assert.match(publish(0.5).text, /For 30 minutes after that/);
    assert.equal(publish(0).msg.key, 'studio_tests.fc_step_publish');
});
