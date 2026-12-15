// @typecheck strict
'use strict';

const { fileStep, files } = require('../fileTools');

module.exports = fileStep('download_files', {
    ...files,
}, 'Save files. Download a single file or a ZIP. Pass a zip_files or pdf_redact_regions handle or Studio file descriptors as source. Omit source for approved copies in the queue.');
