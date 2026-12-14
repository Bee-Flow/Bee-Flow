// @typecheck strict
'use strict';

module.exports = {
    since: 6,
    mobile: { reason: 'Interactive analysis results are available in the web app.' },
    parts: ['root'], label: 'Analysis results', category: 'Data',
    description: 'Visualizes an analysis step result. Bind value to the whole result of a forecast, predict, detect_anomalies or optimize step, e.g. {kind:"formula",expr:"vars.analysis"}. Show a button that runs the action.',
    props: {
        value: { type: 'binding', default: { kind: 'static', value: null } },
        label: { type: 'string', maxLen: 120, default: null },
    },
    events: [], styleKnobs: ['span'], defaultStyle: { span: 12 },
};
