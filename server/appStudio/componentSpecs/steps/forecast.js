// @typecheck strict
'use strict';

const { analysis, column } = require('../analysis');

module.exports = analysis('forecast', {
    dateField: column('Date or timestamp for UTC periods. Weeks start on Monday.', true),
    valueField: column('Numeric observations.', true),
    interval: { type: 'enum', values: ['day', 'week', 'month'], default: 'month' },
    aggregation: { type: 'enum', values: ['sum', 'mean'], default: 'sum' },
    gaps: { type: 'enum', values: ['reject', 'zero'], default: 'reject', description: 'Count missing periods as zero only when they really mean no activity.' },
    method: { type: 'enum', values: ['auto', 'level', 'trend', 'seasonal'], default: 'auto' },
    horizon: { type: 'int', min: 1, max: 36, description: 'Number of periods ahead (default 3).' },
}, 'Time series forecast with backtesting. Use six or more observed periods. Auto compares last value, recent average, linear trend and seasonal repetition (after two cycles). '
    + 'Returns rows:[{date,value}] for future periods, history (latest 60), periods, filled, method, validationCount, mae and baselineMae (one-step error vs last value).');
