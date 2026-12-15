// @typecheck strict
'use strict';

const { fileStep, detection } = require('../fileTools');

module.exports = fileStep('pdf_detect_regions', {
    ...detection,
}, 'Suggest regions in the selected PDF for review. Reads the text layer and optionally uses local OCR. Terms and reusable templates are suggestions only. Returns normalized regions by page without the underlying text.');
