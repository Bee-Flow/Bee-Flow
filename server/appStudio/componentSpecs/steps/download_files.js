// @typecheck strict
'use strict';

const { fileStep, files } = require('../fileTools');

module.exports = fileStep('download_files', {
    ...files,
}, 'Download one file or several files as a single ZIP. Source can be a zip_files or pdf_redact_regions handle or Studio file descriptors. Without source downloads the approved files in the queue. No upload is performed.');
