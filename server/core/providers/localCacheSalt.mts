/**
 * The `cache_salt` a self-hosted vLLM gets per organisation.
 *
 * One vLLM often serves every organisation of a Bee Flow instance, and its
 * automatic prefix cache is shared across all requests unless a request sets
 * `cache_salt` (https://docs.vllm.ai/en/latest/design/prefix_caching.html):
 * the salt goes into the hash of the first block, so only requests with the
 * same salt reuse each other's cached blocks. Without it, a member of one
 * organisation could infer another's cached prompt text from latency.
 *
 * The salt is a keyed hash of the organisation id, never the id itself: it
 * is sent to the inference server, which may log it. Requests within one
 * organisation still share their cache.
 *
 * Keyed from MASTER_ENCRYPTION_KEY when there is one, so the salt is stable
 * across restarts; otherwise from a random per-process key (the isolation
 * holds, the cache only starts cold after a restart).
 *
 * LOCAL_VLLM_CACHE_SALT=0 switches it off for a vLLM build that refuses the
 * field (the old V0 engine answers it with a 400).
 */

import crypto from 'node:crypto';

const LABEL = 'beeflow:vllm-cache-salt:v1:';
let key: Buffer | null = null;

function saltKey(): Buffer {
    if (key) return key;
    const master = process.env.MASTER_ENCRYPTION_KEY;
    key = master
        ? crypto.createHmac('sha256', master).update(LABEL).digest()
        : crypto.randomBytes(32);
    return key;
}

/** Is the salt switched on? On unless LOCAL_VLLM_CACHE_SALT is 0/false/off. */
export function cacheSaltEnabled(): boolean {
    const raw = String(process.env.LOCAL_VLLM_CACHE_SALT ?? '').trim().toLowerCase();
    return !(raw === '0' || raw === 'false' || raw === 'off');
}

/** The salt for an organisation, or undefined when there is none to scope by. */
export function cacheSaltFor(orgId: unknown): string | undefined {
    if (orgId === undefined || orgId === null || orgId === '' || !cacheSaltEnabled()) return undefined;
    return crypto.createHmac('sha256', saltKey()).update(String(orgId)).digest('hex').slice(0, 32);
}
