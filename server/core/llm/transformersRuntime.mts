/**
 * transformersRuntime.mts: the one place the in-process CPU models (the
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
 */

export const ORT_TELEMETRY_ENV = 'ORT_DISABLE_TELEMETRY';

type TransformersModule = typeof import('@huggingface/transformers');

/** Sets the runtime's switches on `env`. Always "1": there is no setting that turns it back on. */
export function applyOnnxRuntimeEnv(env: NodeJS.ProcessEnv = process.env): void {
    env[ORT_TELEMETRY_ENV] = '1';
}

/** Transformers.js, loaded after the runtime's switches are in place. */
export async function loadTransformers(
    importer: () => Promise<TransformersModule> = () => import('@huggingface/transformers'),
): Promise<TransformersModule> {
    applyOnnxRuntimeEnv();
    return importer();
}
