// The `/ai/config/<path>` settings requests the admin AI-config screens send
// (chat model tiers, custom tiers, hidden models, single-model settings,
// Claude settings).
//
// Each helper sends exactly the request the screens used to send inline and
// hands the Response back untouched: callers keep reading `res.ok`, the
// status and the body as before.

import { apiJson } from './typedRequest';
import { API_BASE, authFetch } from '../utils/helpers';

/** GET /ai/config/<path> */
export function getAiConfig(path: string): Promise<Response> {
    return authFetch(`${API_BASE}/ai/config/${path}`);
}

/** POST /ai/config/<path> with a JSON body. */
export function postAiConfig(path: string, body: unknown): Promise<Response> {
    return authFetch(`${API_BASE}/ai/config/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
}

export interface ServerImageModel {
    id: string;
    label: string;
    provider: 'google' | 'azure' | 'openai';
    allowed: boolean;
}

interface ServerImageModels {
    models: ServerImageModel[];
}

export function getServerImageModels() {
    return apiJson<'GET /ai/config/image-generation', ServerImageModels>('GET /ai/config/image-generation');
}

export function saveServerImageModels(allowedModels: string[]) {
    return apiJson<'PUT /ai/config/image-generation', ServerImageModels>('PUT /ai/config/image-generation', { body: { allowedModels } });
}
