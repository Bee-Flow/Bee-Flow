'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { remindImageOn, IMAGE_ON_REMINDER } = require('./imageSwitchReminder.mts');

test('Image on: the last message of the person carries the reminder, after an earlier tip in the conversation', () => {
    const messages = [
        { role: 'system', content: 'base' },
        { role: 'user', content: 'Make an illustration of a beehive' },
        { role: 'assistant', content: 'Tip: switch Image on under + and send your request again.' },
        { role: 'user', content: 'Make an illustration of a beehive' },
    ];
    assert.equal(remindImageOn(messages, true), true);
    assert.equal(messages[3].content, `Make an illustration of a beehive\n\n${IMAGE_ON_REMINDER}`);
    assert.equal(messages[1].content, 'Make an illustration of a beehive');
});

test('a message with files gets the reminder as a text part', () => {
    const messages = [{ role: 'user', content: [{ type: 'text', text: 'like this photo' }, { type: 'image_url', image_url: { url: 'x' } }] }];
    assert.equal(remindImageOn(messages, true), true);
    assert.deepEqual(messages[0].content[2], { type: 'text', text: IMAGE_ON_REMINDER });
    assert.equal(messages[0].content.length, 3);
});

test('Image off or not said: nothing is added', () => {
    for (const flag of [false, null, undefined, 'true']) {
        const messages = [{ role: 'user', content: 'hello' }];
        assert.equal(remindImageOn(messages, flag), false);
        assert.equal(messages[0].content, 'hello');
    }
});

test('no message of the person: nothing is added', () => {
    assert.equal(remindImageOn([{ role: 'system', content: 's' }], true), false);
    assert.equal(remindImageOn(null, true), false);
});
