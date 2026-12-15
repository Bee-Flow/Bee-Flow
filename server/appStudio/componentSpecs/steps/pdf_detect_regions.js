// @typecheck strict
'use strict';

const { fileStep, detection } = require('../fileTools');

module.exports = fileStep('pdf_detect_regions', {
    ...detection,
}, 'Suggest regions. Match terms, contacts or templates in the selected PDF using embedded text and optional OCR. Return normalized regions by page without the underlying text. A person reviews the suggestions.');
