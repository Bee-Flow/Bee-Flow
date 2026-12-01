'use strict';

/** Run: cd server && node --test utils/htmlNesting.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { measureHtml } = require('./htmlNesting.mts');

test('counts the tags and how deep they go', () => {
    assert.deepEqual(measureHtml('<div><p>a<br>b</p><blockquote><b>c</b></blockquote></div>'), { tags: 5, depth: 3 });
    assert.deepEqual(measureHtml('1 < 2 and <3'), { tags: 0, depth: 0 });
});

test('a long row of elements HTML closes by itself is not deep', () => {
    assert.equal(measureHtml('<ul>' + '<li>a'.repeat(1000) + '<p>b'.repeat(1000) + '<hr>'.repeat(100) + '</ul>').depth, 1);
});

test('stops counting at the limits', () => {
    assert.equal(measureHtml('<div>'.repeat(5000), { maxDepth: 100 }).depth, 101);
    assert.equal(measureHtml('<i></i>'.repeat(5000), { maxTags: 100 }).tags, 101);
});
