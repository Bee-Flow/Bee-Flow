// @typecheck strict
'use strict';

const { analysis, column } = require('../analysis');

module.exports = analysis('optimize', {
    mode: { type: 'enum', values: ['budget', 'assignment', 'route'], required: true, description: 'Use only the fields of the chosen mode.' },
    labelField: column('Unique item, task or stop identifier.', true),
    valueField: column('Budget only. Benefit to maximise.'),
    costField: column('Cost per item or eligible task and resource pair.'),
    capacity: { type: 'binding', description: 'Budget only. Total budget, e.g. {kind:"static",value:100}.' },
    resourceField: column('Assignment only. Resource or slot id. One row per allowed pair.'),
    latitudeField: column('Route only. Latitude in degrees.'),
    longitudeField: column('Route only. Longitude in degrees.'),
    start: { type: 'string', maxLen: 120, description: 'Route only. Starting label for the round trip.' },
}, 'Budget, assignment or route planning. Budget: select each item at most once to maximise totalValue within capacity (up to 250 options), rows:[{label,cost,value}], spent and remaining. '
    + 'Assignment: match the most tasks at minimum totalCost, at most one per resource, 100 of each, rows:[{label,resource,cost}] and unassigned labels. Use non-negative costs, benefits and capacity with at most two decimals. '
    + 'Route: shortest closed tour of 2–14 stops, starting at start, rows:[{label,km}] per leg and totalKm. Great-circle distances only, never road distances.');
