// @typecheck strict
'use strict';

const { field, fields, rows } = require('../operationFields');

module.exports = {
    since: 5,
    mobile: { reason: 'The interactive resource planner is available in the browser.' },
    parts: ['root'],
    label: 'Resource planner', category: 'Data',
    description: 'Schedule work by day and resource, with capacity warnings. '
        + 'Use source for bookings (resourceIdKey holds a resource id, dateKey is YYYY-MM-DD, hoursKey a number) and resources for people or equipment. Capacity is hours per weekday, 8 unless mapped. availabilityKey names an optional date-to-hours map. onRowClick opens a booking. onCardMove supplies form.item (original booking), form.date and form.resourceId. onClick on an empty slot supplies form.date and form.resourceId. Wire moves to an update_record then refresh the source.',
    events: ['onRowClick', 'onCardMove', 'onClick'],
    props: {
        ...fields(),
        resources: rows(),
        resourceIdKey: field('resourceId'), dateKey: field('date'), hoursKey: field('hours'),
        startKey: field('start'), detailKey: field('detail'), toneKey: field('tone'),
        resourceKey: field('id'), nameKey: field('name'), subtitleKey: field('subtitle'),
        capacityKey: field(null), availabilityKey: field(null),
        startDate: { type: 'string', maxLen: 10, default: null },
        days: { type: 'enum', values: ['1', '5', '7', 'month'], default: '5' },
    },
    styleKnobs: ['span', 'height'],
    defaultStyle: { span: 12 },
};
