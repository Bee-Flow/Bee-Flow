// @typecheck strict
'use strict';

const { fileComponent } = require('../fileTools');

module.exports = fileComponent('File queue',
    'Manage files. Search, select, cancel and retry items in a local queue. Shows per-file and overall progress. Use workspace to link a file_dropzone, pdf_redaction_editor and batch_process. onRowClick receives an id and position. ui.files.<workspace> has count, pending, ready, approved, failed, scans, cancelled, busy and selected.',
    {
        title: { type: 'string', maxLen: 120, default: null },
        allowRemove: { type: 'boolean', default: true },
        allowDownload: { type: 'boolean', default: true, description: 'Show the ZIP download control.' },
        downloadMode: { type: 'enum', values: ['approved', 'originals'], default: 'approved', description: 'Approved PDF copies only by default. For a collection of unprocessed files, originals asks before downloading the originals.' },
    }, ['header', 'progress', 'filters', 'list', 'item', 'status', 'actions'], ['onRowClick']);
