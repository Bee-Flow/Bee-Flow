'use strict';
/**
 * Asking for a generated picture where there is no image tool (routes/ai/directChat/promptContext.js
 * capabilityContextFor): the first answer is one plain sentence and what can be done instead; an
 * administrator also hears where image generation is switched on.
 *
 * Run: cd server && node --test routes/ai/directChat/mediaUnavailableNote.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { capabilityContextFor } = require('./promptContext');

const tools = [{ function: { name: 'office_edit' } }];

test('no image tool: answer at once, plainly, with the alternatives; the place to switch it on only for an administrator', () => {
    const member = capabilityContextFor(tools, {});
    assert.match(member, /answer at once, without other tools: one plain sentence that it is not available here, then what you can do instead \(use a picture they attach, a colour, or shapes\)/);
    assert.match(member, /An administrator can switch it on\./);
    assert.doesNotMatch(member, /Admin ›/);
    const admin = capabilityContextFor(tools, { isAdmin: true });
    assert.match(admin, /switched on under Admin › AI & agents › Models › Image generation \(in Dutch: Beheer › AI en agents › Modellen › Afbeeldingen maken\)/);
    assert.equal(capabilityContextFor([...tools, { function: { name: 'generate_image' } }], { isAdmin: true }), '');
    assert.equal(capabilityContextFor(tools, { imageSwitchedOff: true }), '', 'the composer switch has its own note');
});
