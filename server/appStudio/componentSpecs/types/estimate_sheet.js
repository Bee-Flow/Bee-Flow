// @typecheck strict
'use strict';

const { field, fields } = require('../operationFields');

module.exports = {
    since: 5,
    mobile: { reason: 'The interactive estimate is available in the browser.' },
    parts: ['root'],
    label: 'Estimate', category: 'Data',
    description: 'Group line items, edit quantities and calculate costs. '
        + 'Each line is quantity × unitCost plus quantity × hoursPerUnit × hourlyRate. Map both labour fields or neither. Optional groupKey and subgroupKey group rows. onRowClick opens a line. onChange receives form.item (original row), form.quantity, form.unitCost and, for labour, form.hoursPerUnit and form.hourlyRate. Use update_record then refresh. Totals stay hidden for unreadable values.',
    events: ['onRowClick', 'onChange'],
    props: {
        ...fields(),
        quantityKey: field('quantity'), unitCostKey: field('unitCost'), unitKey: field('unit'),
        groupKey: field('group'), subgroupKey: field('subgroup'),
        hoursPerUnitKey: field(null), hourlyRateKey: field(null),
    },
    styleKnobs: ['span', 'height'],
    defaultStyle: { span: 12 },
};
