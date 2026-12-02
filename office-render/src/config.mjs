// @ts-check
/**
 * The converter's settings, all from the environment, all with a generous default.
 *
 *   OFFICE_RENDER_PORT              port of the HTTP wrapper (default 8400)
 *   OFFICE_RENDER_CONCURRENCY       conversions running at once (default 1); each is one office process
 *   OFFICE_RENDER_QUEUE_MAX         conversions waiting for a slot (default 8; 0 = none wait, the rest get 429)
 *   OFFICE_RENDER_TIMEOUT_MS        hard limit of one conversion; the process group is killed (default 60000)
 *   OFFICE_RENDER_MAX_INPUT_BYTES   largest file accepted (default 50 MB)
 *   OFFICE_RENDER_MAX_OUTPUT_BYTES  largest PDF handed back (default 100 MB)
 *   OFFICE_RENDER_NICE              CPU priority of the office process, 0-19 (default 10; 0 = normal)
 *   OFFICE_RENDER_API_KEY           when set, every /convert must carry it as a bearer token
 *   OFFICE_RENDER_SOFFICE           the soffice binary (default: soffice on PATH)
 *   OFFICE_RENDER_PROFILE_TEMPLATE  the baked profile each job copies (default /opt/office-render/profile)
 *   OFFICE_RENDER_WORK_DIR          where job directories go (default: the OS temp directory)
 *
 * A value that is not a whole number inside its bounds falls back to the default with one warning, so an
 * install that carries an old bad value keeps starting.
 */

import os from 'node:os';

/**
 * @typedef {{
 *   port: number, concurrency: number, queueMax: number, timeoutMs: number,
 *   maxInputBytes: number, maxOutputBytes: number, nice: number, apiKey: string,
 *   soffice: string, profileTemplate: string, workDir: string,
 * }} RenderConfig
 */

const MB = 1024 * 1024;

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {string} name
 * @param {number} fallback
 * @param {{ min: number, max?: number }} bounds
 * @param {(msg: string) => void} warn
 */
function int(env, name, fallback, { min, max = Number.MAX_SAFE_INTEGER }, warn) {
    const raw = (env[name] ?? '').trim();
    if (raw === '') return fallback;
    const n = Number(raw);
    if (Number.isInteger(n) && n >= min && n <= max) return n;
    warn(`${name}=${JSON.stringify(raw)} is not a whole number from ${min} to ${max}; using ${fallback}`);
    return fallback;
}

/**
 * @param {NodeJS.ProcessEnv} [env]
 * @param {(msg: string) => void} [warn]
 * @returns {RenderConfig}
 */
export function readConfig(env = process.env, warn = () => {}) {
    return {
        port: int(env, 'OFFICE_RENDER_PORT', 8400, { min: 1, max: 65535 }, warn),
        concurrency: int(env, 'OFFICE_RENDER_CONCURRENCY', 1, { min: 1, max: 64 }, warn),
        queueMax: int(env, 'OFFICE_RENDER_QUEUE_MAX', 8, { min: 0 }, warn),
        timeoutMs: int(env, 'OFFICE_RENDER_TIMEOUT_MS', 60_000, { min: 1000 }, warn),
        maxInputBytes: int(env, 'OFFICE_RENDER_MAX_INPUT_BYTES', 50 * MB, { min: 1 }, warn),
        maxOutputBytes: int(env, 'OFFICE_RENDER_MAX_OUTPUT_BYTES', 100 * MB, { min: 1 }, warn),
        nice: int(env, 'OFFICE_RENDER_NICE', 10, { min: 0, max: 19 }, warn),
        apiKey: (env.OFFICE_RENDER_API_KEY ?? '').trim(),
        soffice: (env.OFFICE_RENDER_SOFFICE ?? '').trim() || 'soffice',
        profileTemplate: (env.OFFICE_RENDER_PROFILE_TEMPLATE ?? '').trim() || '/opt/office-render/profile',
        workDir: (env.OFFICE_RENDER_WORK_DIR ?? '').trim() || os.tmpdir(),
    };
}
