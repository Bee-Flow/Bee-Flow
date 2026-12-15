// @typecheck strict
'use strict';

const { fileComponent } = require('../fileTools');

module.exports = fileComponent('PDF redaction editor',
    'Review a local PDF and permanently erase selected areas. Connect a file_dropzone with process "review" using the same workspace. Draw or undo regions, compare with a slider, inspect text and review each page. Exports a fresh image PDF with the original page dimensions. Editing invalidates approval. onChange sends approval and counts without filenames or text.',
    {
        allowDownload: { type: 'boolean', default: true },
        allowTemplates: { type: 'boolean', default: true, description: 'Allow saving and reusing manually drawn rectangles during this visit.' },
        showText: { type: 'boolean', default: true, description: 'Offer a local view of recognized text with page coordinates.' },
        view: { type: 'enum', values: ['regions', 'original', 'copy', 'swipe'], default: 'regions' },
    }, ['header', 'tools', 'page', 'region', 'actions', 'notice'], ['onChange']);
