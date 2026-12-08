/**
 * Where the WhisperX service is and how this server proves itself to it: one answer for every
 * caller (the meeting-notes transport transcribeWhisperX.js, its diarisation call in
 * transcribeScaleway.js, and the transcribe_audio tool in integrations/transcriptionTools.js).
 *
 *   url     WHISPERX_URL (deployment wiring) wins over the admin setting `whisperx_url`
 *           (Admin → Platform services → Transcription, stored as a secret)
 *   token   WHISPERX_API_KEY wins over the admin secret `whisperx_token`; sent as `X-API-Key`
 *           and as a bearer token, so the Bee Flow WhisperX and a third-party server both read
 *           it. The shared SERVICES_API_KEY of the sidecars is never sent: the recording goes
 *           to this one service, and so does only this service's own key.
 *
 * Recordings and the token travel over https. Plain http is accepted only for an address on
 * this server's own network, decided as for a self-hosted model runtime
 * (core/providers/localModels.js isPrivateHostUrl): loopback, a private or link-local address, a
 * single-label container name (`whisperx`), or a `.local` / `.internal` / `.localhost` name.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { isPrivateHostUrl } = nodeRequire('../providers/localModels.js') as { isPrivateHostUrl: (url: string) => boolean };

interface SecretPort { getSecret: (key: string) => Promise<unknown> }

export interface WhisperxEndpoint {
    /** The base address, without a trailing slash. */
    url: string;
    /** The credential headers (empty when no token is configured). */
    headers: Record<string, string>;
}

/** A WhisperX setting that cannot be used; `message` is shown to an administrator. */
export class WhisperxConfigError extends Error {
    readonly code: 'not_configured' | 'bad_url' | 'plain_http';
    constructor(code: WhisperxConfigError['code'], message: string) {
        super(message);
        this.name = 'WhisperxConfigError';
        this.code = code;
    }
}

/** Why this address cannot be used for WhisperX, or null when it can. */
export function whisperxUrlProblem(raw: string): WhisperxConfigError | null {
    let url: URL;
    try {
        url = new URL(raw);
    } catch {
        return new WhisperxConfigError('bad_url', 'The WhisperX URL must be a valid https:// address.');
    }
    if (url.protocol === 'https:') return null;
    if (url.protocol !== 'http:') return new WhisperxConfigError('bad_url', 'The WhisperX URL must be a valid https:// address.');
    if (isPrivateHostUrl(url.href)) return null;
    return new WhisperxConfigError('plain_http', `The WhisperX URL must use https://: ${url.hostname} is not on this server's own network, and recordings are not sent there unencrypted.`);
}

/** The credential headers for a token (none for an empty one). */
export function whisperxHeaders(token: string | null | undefined): Record<string, string> {
    const value = String(token ?? '').trim();
    return value ? { 'X-API-Key': value, Authorization: `Bearer ${value}` } : {};
}

/**
 * The WhisperX address and credentials in force. Throws WhisperxConfigError when no address is
 * set, or when it is plain http to an address outside this server's network.
 */
export async function resolveWhisperxEndpoint(deps: {
    env?: Record<string, string | undefined>;
    store?: SecretPort;
} = {}): Promise<WhisperxEndpoint> {
    const env = deps.env ?? process.env;
    const store = deps.store ?? (nodeRequire('../../stores/configStore.js') as SecretPort);
    const configured = String(env.WHISPERX_URL || (await store.getSecret('whisperx_url')) || '').trim();
    if (!configured) {
        throw new WhisperxConfigError('not_configured', 'WhisperX URL not configured. Set WHISPERX_URL, or add your self-hosted WhisperX URL under Admin → Platform services → Transcription.');
    }
    const problem = whisperxUrlProblem(configured);
    if (problem) throw problem;
    const token = env.WHISPERX_API_KEY || (await store.getSecret('whisperx_token'));
    return { url: configured.replace(/\/+$/, ''), headers: whisperxHeaders(typeof token === 'string' ? token : null) };
}
