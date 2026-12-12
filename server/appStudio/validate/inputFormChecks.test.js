'use strict';

/**
 * A field outside a form: the builder reads the English message, a person reads `msg` in their
 * language, named by the field's label and never by its type id.
 *
 * Run: node --test appStudio/validate/inputFormChecks.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateAppDefinition } = require('../validate');
const { canonicalizeAppDefinition } = require('../canonicalize');
const { outsideFormFinding } = require('./inputFormChecks.mts');

/** @param {Record<string, unknown>} props */
function appWith(props) {
    return canonicalizeAppDefinition({
        version: 1,
        screens: [{ id: 'scr_main01', name: 'Main', sections: [{ id: 'sec_main01', children: [
            { id: 'cmp_check1', type: 'input_checkbox', props },
        ] }] }],
    }).def;
}

test('the validator names a field outside a form by its label, in a sentence a person reads', () => {
    const { warnings } = validateAppDefinition(appWith({ name: 'agree', label: 'Akkoord' }));
    const w = warnings.find((x) => x.code === 'input.outside_form');
    assert.ok(w, JSON.stringify(warnings));
    assert.deepEqual(w.msg, { key: 'studio_canvas.input_outside_form', values: { label: 'Akkoord' } });
});

test('a field without a label gets the sentence that names no field', () => {
    assert.deepEqual(outsideFormFinding('input_text', { label: '  ' }, 'p').msg, { key: 'studio_canvas.input_outside_form_unnamed' });
    assert.equal(outsideFormFinding('input_text', {}, 'p').severity, 'warning');
});
