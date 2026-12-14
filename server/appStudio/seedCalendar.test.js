'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { dateSeedRows } = require('./seedCalendar.mts');

test('only date fields move to the install week, keeping weekdays, references and seed data intact', () => {
    const seed = { jobs: [{ title: '2026-03-20', due: '2026-03-20', person: { $ref: 'p' } }, { due: null }] };
    const model = { tables: [{ id: 'jobs', fields: [{ key: 'title', type: 'text' }, { key: 'due', type: 'date' }] }] };
    const result = dateSeedRows(seed, model, '2026-03-16', '2026-04-01');
    assert.deepEqual(result.jobs, [{ ...seed.jobs[0], due: '2026-04-03' }, { due: null }]);
    assert.equal(seed.jobs[0].due, '2026-03-20');
    assert.equal(dateSeedRows(seed, model, '2026-02-31', '2026-04-01'), seed);
});
