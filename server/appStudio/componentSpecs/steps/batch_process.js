// @typecheck strict
'use strict';

const { fileStep, detection } = require('../fileTools');

module.exports = fileStep('batch_process', {
    operation: { type: 'enum', values: ['review', 'ocr', 'cancel', 'retry', 'resume', 'select', 'clear'], default: 'review' },
    index: { type: 'binding', description: 'Zero-based queue position for select.' },
    ...detection,
}, 'Run a batch. Process collected PDFs one at a time and return counts. Use review to suggest regions or ocr to read pages. Cancel pending work, retry failures or resume cancelled files. Use select to change the current item and clear to ask before emptying the queue.');
