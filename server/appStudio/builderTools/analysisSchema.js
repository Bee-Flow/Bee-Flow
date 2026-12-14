// @typecheck strict
'use strict';

/** Both tools use the same setting names as Data → Analysis and the step catalogue. */
const key = { type: 'string' };
const properties = {
    tableId: { type: 'string', description: 'App or model table id or key. Optional for one table.' },
    analysis: {
        type: 'object',
        description: 'Use field keys. forecast: dateField, valueField, interval?, horizon?. predict: valueField, features, scenario? (one number per key). detect_anomalies: valueField, groupField?, threshold?. optimize: mode, labelField and budget(costField,valueField,capacity), assignment(resourceField,costField) or route(latitudeField,longitudeField,start). Infer only unambiguous fields.',
        properties: {
            kind: { type: 'string', enum: ['forecast', 'predict', 'detect_anomalies', 'optimize'] },
            mode: { type: 'string', enum: ['budget', 'assignment', 'route'] },
            dateField: key, valueField: key, labelField: key, groupField: key,
            resourceField: key, costField: key, latitudeField: key, longitudeField: key,
            interval: { type: 'string', enum: ['day', 'week', 'month'] },
            aggregation: { type: 'string', enum: ['sum', 'mean'] },
            gaps: { type: 'string', enum: ['reject', 'zero'] },
            method: { type: 'string', enum: ['auto', 'level', 'trend', 'seasonal'] },
            horizon: { type: 'integer', minimum: 1, maximum: 36 },
            threshold: { type: 'number', minimum: 1, maximum: 10 },
            features: { type: 'array', items: key, minItems: 1, maxItems: 8 },
            scenario: { type: 'object' }, capacity: { type: 'number' }, start: key,
        },
        required: ['kind'],
    },
    where: { type: 'object', properties: { field: key, value: { description: 'Exact non-empty string, number or boolean.' } }, required: ['field', 'value'] },
};
module.exports = { properties };
