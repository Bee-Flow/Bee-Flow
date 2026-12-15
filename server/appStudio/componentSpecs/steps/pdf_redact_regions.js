// @typecheck strict
'use strict';

const { fileStep } = require('../fileTools');

module.exports = fileStep('pdf_redact_regions', {
    regions: { type: 'binding', description: 'Additional {x,y,width,height,page?,anchor?} templates to review before export. Omit to build an approved copy.' },
}, 'Redact a PDF. Add regions or build the selected approved PDF copy. Adding a region invalidates approval. Without regions every page must have been reviewed in pdf_redaction_editor. Returns a browser-only handle for download_files.');
