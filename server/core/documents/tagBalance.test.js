'use strict';

// Run: cd server && node --test core/documents/tagBalance.test.js

const test = require('node:test');
const assert = require('node:assert');
const { nestingChange, nestingRefusal } = require('./tagBalance.mts');

test('a closing </header> replaced by </div> changes the nesting', () => {
    const find = '<div class="company">Industrieweg 14</div>\n</header>';
    const replace = '<div class="company">Industrieweg 14</div>\n</div>';
    assert.deepStrictEqual(nestingChange(find, replace), { tag: 'div', before: 0, after: -1 });
    assert.match(String(nestingRefusal(find, replace)), /Not applied/);
});

test('text edits, inserted and removed elements keep the nesting', () => {
    assert.strictEqual(nestingChange('<dd>24 december 2026</dd>', '<dd>31 december 2026</dd>'), null);
    assert.strictEqual(nestingChange('</tr>\n</tbody>', '</tr>\n<tr><td>Spoed</td><td class="num">1</td></tr>\n</tbody>'), null);
    assert.strictEqual(nestingChange('<p>Old line</p><p>Gone</p>', '<p>Old line</p>'), null);
    assert.strictEqual(nestingChange('Datum: 24 november', 'Datum: 25 november<br>'), null, 'void elements count for nothing');
    assert.strictEqual(nestingChange('<td>{{amount}}</td>', '<td><!-- <div> -->{{amount}}</td>'), null, 'tags inside a comment are not tags');
    assert.strictEqual(nestingRefusal('<h1>Offerte</h1>', '<h1><span style="color: #1F3864">Offerte</span></h1>'), null);
});

test('an element left open by the replacement is refused', () => {
    assert.match(String(nestingRefusal('<p>Intro</p>', '<section><p>Intro</p>')), /<section>/);
});
