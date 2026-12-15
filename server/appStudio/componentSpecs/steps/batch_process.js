// @typecheck strict
'use strict';

const { fileStep, detection } = require('../fileTools');

module.exports = fileStep('batch_process', {
    operation: { type: 'enum', values: ['review', 'ocr', 'cancel', 'retry', 'resume', 'select', 'clear'], default: 'review' },
    index: { type: 'binding', description: 'Zero-based queue position for select.' },
    ...detection,
}, 'Process a local PDF batch, or control its queue. Review reads pages and suggests regions, ocr reads text, cancel stops remaining work, retry retries failures and resume continues cancelled files. Select changes the current item and clear asks before clearing. Processing runs serially and skips completed files. Returns queue counts.');
