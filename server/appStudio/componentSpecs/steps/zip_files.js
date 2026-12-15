// @typecheck strict
'use strict';

const { fileStep, files } = require('../fileTools');

module.exports = fileStep('zip_files', {
    ...files,
}, 'Create a ZIP. Package approved copies by default or pass a list of Studio files. Including local originals requires confirmation. Pass the temporary resultVar handle as source to download_files.');
