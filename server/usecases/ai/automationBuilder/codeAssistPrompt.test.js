'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { CODE_ASSIST_SYSTEM_PROMPT, repairNeeds } = require('./codeAssistPrompt');
const { analyzeCode } = require('../../../core/automationModel/codeSafety');

/** The worked example inside the prompt: the code the model copies. */
function promptExample() {
    const m = CODE_ASSIST_SYSTEM_PROMPT.match(/```js\n([\s\S]*?)```/);
    assert.ok(m, 'the prompt carries a ```js example');
    return m[1];
}

test('the prompt example declares every input it reads, with its default, the way the parser reads it', () => {
    const analysis = analyzeCode(promptExample());
    const byName = Object.fromEntries((analysis.params || []).map((p) => [p.name, p]));
    assert.deepEqual(Object.keys(byName).sort(), ['amount', 'currency', 'vatRate']);
    assert.equal(byName.vatRate.default, 21);
    assert.equal(byName.currency.default, 'EUR');
    assert.deepEqual(repairNeeds(analysis).docs, [], 'copying the example must not trigger a CHECK REPORT round');
});

test('the prompt example writes one @param line per input, as the PARAMETERS rule asks', () => {
    const example = promptExample();
    assert.match(example, /@param \{number\} inputs\.amount - /);
    assert.match(example, /@param \{number\} \[inputs\.vatRate=21\] - /);
    assert.match(example, /@param \{'EUR'\|'USD'\} \[inputs\.currency='EUR'\] - /);
});
