// @typecheck strict
'use strict';

const { analysis, column } = require('../analysis');

module.exports = analysis('detect_anomalies', {
    valueField: column('Numeric observations to compare.', true),
    labelField: column('Row identifier for review, for example an invoice number.'),
    groupField: column('Compare peers within each group. At least five readings per group.'),
    threshold: { type: 'number', min: 1, max: 10, description: 'Robust deviations from the median (default 3.5). Higher flags fewer values.' },
}, 'Outliers by median absolute deviation. Falls back to interquartile range or deviations from a constant. Returns checked, small (rows in small groups), empty, count, truncated and the top 100 rows:[{label,group,value,median,lower,upper,score,direction,method}]. A flag warrants review, not a conclusion.');
