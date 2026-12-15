// @typecheck strict
'use strict';

const { fileComponent, detection } = require('../fileTools');

module.exports = fileComponent('Local file picker',
    'Pick or drop files into a local queue, without uploading them. Set process to review for PDF suggestions with local OCR on scans, ocr to read pages, or collect for arbitrary files. Pair with file_batch_queue and pdf_redaction_editor sharing workspace. onChange receives counts only. Do not bind a second batch_process if automatic processing is enabled.',
    {
        label: { type: 'string', maxLen: 120, default: null },
        accept: { type: 'string', maxLen: 180, default: '.pdf', description: 'Comma-separated extensions or MIME types. Use * for any file.' },
        maxFiles: { type: 'int', min: 1, max: 500, default: 100 },
        maxFileMB: { type: 'int', min: 1, max: 64, default: 32 },
        allowFolder: { type: 'boolean', default: true },
        process: { type: 'enum', values: ['collect', 'review', 'ocr'], default: 'collect' },
        ...detection,
    }, ['target', 'button', 'hint', 'error'], ['onChange']);
