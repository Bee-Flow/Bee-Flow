// @typecheck strict
/**
 * transformersRuntime.js: the one place the in-process CPU models (the
 * embedder, the cross-encoder, Whisper) load Transformers.js, and with it
 * onnxruntime-node.
 *
 * The runtime runs with its usage telemetry off. ORT_DISABLE_TELEMETRY is the
 * runtime's own switch and it is read when the library loads, so it is set
 * here, before the first import, whatever the environment says: a model that
 * runs inside the server makes no call of its own to anyone.
 *
 * Load Transformers.js through `loadTransformers()`, never with a bare
 * `import('@huggingface/transformers')`.
 *
 * A .js file on purpose: agent-hub's typecheck reaches this module through the
 * route types (src/api/apiTypes.generated.ts) and does not check JavaScript,
 * while it cannot resolve this server-only package. The server's typecheck
 * checks it (// @typecheck strict).
 */
'use strict';

const ORT_TELEMETRY_ENV = 'ORT_DISABLE_TELEMETRY';

/** @typedef {typeof import('@huggingface/transformers')} TransformersModule */

/**
 * Sets the runtime's switches on `env`. Always "1": there is no setting that turns it back on.
 * @param {NodeJS.ProcessEnv} [env]
 */
function applyOnnxRuntimeEnv(env = process.env) {
    env[ORT_TELEMETRY_ENV] = '1';
}

/**
 * Transformers.js, loaded after the runtime's switches are in place.
 * @param {() => Promise<TransformersModule>} [importer]
 * @returns {Promise<TransformersModule>}
 */
async function loadTransformers(importer = () => import('@huggingface/transformers')) {
    applyOnnxRuntimeEnv();
    return importer();
}

module.exports = { ORT_TELEMETRY_ENV, applyOnnxRuntimeEnv, loadTransformers };
