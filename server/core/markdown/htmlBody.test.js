'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { markdownToHtml, repairEscapedHtml } = require('./index');

const SOURCE = '<div style="font-family: Arial"><h2>Title</h2><ul><li>one</li></ul></div>';
const ESCAPED = '<p>&lt;div style=&quot;font-family: Arial&quot;&gt;&lt;h2&gt;Title&lt;/h2&gt;&lt;ul&gt;&lt;li&gt;one&lt;/li&gt;&lt;/ul&gt;&lt;/div&gt;</p>';

test('a body written as HTML is read as HTML, not shown as literal tags', () => {
    const html = markdownToHtml(SOURCE);
    assert.equal(html, '<h2>Title</h2><ul><li><p>one</p></li></ul>');
    assert.ok(!html.includes('&lt;'));
});

test('Markdown that merely mentions a tag stays Markdown', () => {
    assert.match(markdownToHtml('Use the `<div>` tag'), /<code>&lt;div&gt;<\/code>/);
});

test('a body stored as escaped HTML text is repaired on read, other bodies are untouched', () => {
    assert.equal(repairEscapedHtml(ESCAPED), '<h2>Title</h2><ul><li><p>one</p></li></ul>');
    assert.equal(repairEscapedHtml('<p>plain &lt;b&gt; text</p>'), '<p>plain &lt;b&gt; text</p>');
});
