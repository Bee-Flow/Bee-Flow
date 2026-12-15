// @typecheck strict
'use strict';

const { fileStep, files } = require('../fileTools');

module.exports = fileStep('zip_files', {
    ...files,
}, 'Package approved copies or a list of files into a ZIP locally. Returns a temporary handle in resultVar. Pass it as source to download_files. When packaging local files the default excludes originals and unapproved copies.');
