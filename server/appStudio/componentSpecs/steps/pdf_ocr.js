// @typecheck strict
'use strict';

const { fileStep, processing } = require('../fileTools');

module.exports = fileStep('pdf_ocr', {
    ...processing,
    shareText: { type: 'boolean', default: false, description: 'Ask the person before returning the selected document text and coordinates to resultVar. Off keeps text private to the editor.' },
}, 'Read the selected PDF locally, including scans. Shows text and normalized word boxes by page in pdf_redaction_editor. Returns counts by default. With shareText and consent, resultVar also gets pages:[{page,words:[{text,x,y,width,height}]}].');
