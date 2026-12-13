// @typecheck strict
'use strict';

const { field, fields } = require('../operationFields');

module.exports = {
    since: 5,
    mobile: { reason: 'The interactive work queue is available in the browser.' },
    parts: ['root'],
    label: 'Work queue', category: 'Data',
    description: 'Find, inspect and complete tasks by due date and status. '
        + 'Use source for tasks. Optional dueKey holds YYYY-MM-DD. A task is complete when statusKey equals doneValue. toneKey can hold blue, teal, amber, red, violet or neutral. onRowClick opens a row. Bind onChange to show an action for each open task, using form.item (the row) and form.value (doneValue), then refresh.',
    events: ['onRowClick', 'onChange'],
    props: {
        ...fields(),
        detailKey: field('detail'), descriptionKey: field('description'), statusKey: field('status'),
        priorityKey: field('priority'), assigneeKey: field('assignee'), dueKey: field('due'), toneKey: field('tone'),
        doneValue: { type: 'string', maxLen: 120, default: 'done' },
        actionLabel: { type: 'string', maxLen: 80, default: null },
        initialFilter: { type: 'enum', values: ['open', 'today', 'late', 'upcoming', 'all', 'done'], default: 'open' },
    },
    styleKnobs: ['span', 'height'],
    defaultStyle: { span: 12 },
};
