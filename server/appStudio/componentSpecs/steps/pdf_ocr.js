// @typecheck strict
'use strict';

const { fileStep, processing } = require('../fileTools');

module.exports = fileStep('pdf_ocr', {
    ...processing,
    shareText: { type: 'boolean', default: false, description: 'Ask the person before returning the selected document text and coordinates to resultVar. Off keeps text private to the editor.' },
}, 'Read PDF text. Use local OCR on scans. Show words and normalized boxes in pdf_redaction_editor. Return counts by default. With shareText and consent, resultVar also gets pages:[{page,words:[{text,x,y,width,height}]}].');
