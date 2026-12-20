'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { waitIssue } = require('./durableWait.mts');
const { validateDefinition } = require('../../automation/validate');

const callback = { id: 'wait', type: 'wait', waitMode: 'callback', callbackTimeoutSeconds: 60 };
const send = { id: 'send', type: 'http_request', method: 'POST', url: 'https://example.test/submit', sendWaitCallback: true };

function issues(steps) {
    const edges = steps.map(({ id }, index) => ({ from: index === 0 ? 'trigger' : steps[index - 1].id, to: id }));
    const result = validateDefinition({ trigger: { id: 'trigger', type: 'trigger', kind: 'manual' }, steps, edges });
    return [...result.errors, ...result.warnings].map(issue => issue.code);
}

test('date waits require a real instant with a time zone and callback windows are bounded', () => {
    for (const until of ['2027-05-04T20:01:00Z', '2027-05-04T12:13:00-03:00']) {
        assert.equal(waitIssue({ waitMode: 'until', until }), null);
    }
    for (const until of ['2027-05-04T20:01:00', '2027-02-31T12:13:00Z', '', 'tomorrow']) {
        assert.ok(waitIssue({ waitMode: 'until', until }));
    }
    for (const seconds of [59, 60.5, 2592001]) assert.ok(waitIssue({ ...callback, callbackTimeoutSeconds: seconds }));
    assert.equal(waitIssue({ ...callback, callbackTimeoutSeconds: 2592000 }), null);
});

test('callback credentials have one fixed HTTPS destination and one direct wait', () => {
    assert.ok(!issues([send, callback]).includes('http_request.callback'));
    for (const steps of [[send], [{ ...send, method: 'GET' }, callback], [{ ...send, url: 'https://{{trigger.output.host}}' }, callback]]) {
        assert.ok(issues(steps).includes('http_request.callback'));
    }
    assert.ok(issues([{ id: 'loop', type: 'loop', overRef: 'trigger.output.items', body: [callback] }]).includes('wait.nested'));
    assert.ok(issues([{ ...callback, forEach: { overRef: 'trigger.output.items' } }]).includes('wait.nested'));
});

test('callback delivery only accepts the 2xx policy, including implicit 2xx for older steps', () => {
    const statusIssue = 'http_request.acceptedStatuses';
    assert.ok(!issues([send, callback]).includes(statusIssue));
    assert.ok(!issues([{ ...send, acceptedStatuses: '200-299' }, callback]).includes(statusIssue));
    for (const acceptedStatuses of ['all', '200-299,409', '301-399']) {
        assert.ok(issues([{ ...send, acceptedStatuses }, callback]).includes(statusIssue));
        assert.ok(!issues([{ ...send, sendWaitCallback: false, acceptedStatuses }]).includes(statusIssue));
    }
});
