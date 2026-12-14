// @typecheck strict
'use strict';

const { analysis, column } = require('../analysis');

module.exports = analysis('predict', {
    valueField: column('Numeric target. Known values train the model, blanks receive predictions.', true),
    features: { type: 'stringList', required: true, maxItems: 8, description: 'One to eight numeric input keys, excluding the target.' },
    labelField: column('Optional row label.'),
    scenario: { type: 'binding', description: 'Optional object with one number per feature, e.g. a formula on value.inputs. Predict this instead of blank targets.' },
}, 'Numeric prediction by ridge regression. At least 10 examples and 3 per feature. Returns trainingCount, features, five-fold mae and baselineMae (mean predictor), rows:[{label,value,outsideRange}] for a scenario or up to 100 unknown targets.');
