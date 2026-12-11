// @typecheck strict
'use strict';

/**
 * code: the pin of an app's code on the server, { tree, build?, schema? } (each "sha256:<hex>").
 * The code files themselves live next to the definition (stores/studioAppCode); the pin names the
 * tree of files and the build the server made from it, so versions, publishing and the definition
 * hash see every change of code. Only the server writes it: the app_code_* tools and every path
 * that builds (buildAndPin in code/codeTree.mts). Cleaning: code/codeComponents.mts.
 */

/**
 * @param {unknown} value
 * @param {(code: string, path: string, message: string) => void} push
 */
const canon = (value, push) => require('../code/codeComponents.mts').canonCodePin(value, push);

module.exports = {
    key: 'code',
    since: 4,
    canon,
    public: false,
    shape: '{ tree: "sha256:…", build?: "sha256:…", schema?: "sha256:…" }',
    description: 'The pin on the app code tree and its build, written by the server. '
        + 'The app_code_* tools write the files and build them; this key changes with every build and is never written by hand.',
};
