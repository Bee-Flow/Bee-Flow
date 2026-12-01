/**
 * Which image models the server and its organisations allow. The organisation's
 * admin picks them on the "Image generation" card of the admin Models page
 * (routes/ai/config/imageGenerationRoute.mts); nothing picked means every
 * configured model. The AI then chooses among the allowed ones per request
 * (core/tools/imageGenTool.js), by short key (./imageModelKeys.mts).
 *
 * Stored as one config value per organisation, `image_allowed_models_org_<id>`:
 * a list of configured model ids. An id that is no longer configured is
 * ignored; when none of the stored ids is configured any more, every
 * configured model is allowed again (the admin's choice cannot lock the
 * organisation out by a provider change).
 */

import { createRequire } from 'node:module';
import { imageModelChoices, type ConfiguredImageModel, type ImageModelChoice } from './imageModelKeys.mts';

const nodeRequire = createRequire(import.meta.url);

interface ConfigStore {
    getConfig(key: string): Promise<unknown>;
    setConfig(key: string, value: unknown): Promise<unknown>;
}
interface ImageModels { listImageModels(): Promise<ConfiguredImageModel[]> }

/** Resolved at call time so a test can replace one. */
export const seams = {
    configStore: () => nodeRequire('../../stores/configStore') as ConfigStore,
    imageModels: () => nodeRequire('./imageModels.mts') as ImageModels,
};

export const MAX_ALLOWED_IMAGE_MODELS = 50;
const SERVER_KEY = 'image_allowed_models';

const configKey = (orgId: string): string => `image_allowed_models_org_${orgId}`;

/** The stored ids of one organisation (an array of text, or the same as JSON text); [] = all. */
export function parseAllowedIds(raw: unknown): string[] {
    let value = raw;
    if (typeof value === 'string') {
        if (!value.trim()) return [];
        try { value = JSON.parse(value); } catch { return []; }
    }
    if (!Array.isArray(value)) return [];
    const out: string[] = [];
    for (const v of value) {
        if (typeof v === 'string' && v.trim() && !out.includes(v.trim())) out.push(v.trim());
        if (out.length >= MAX_ALLOWED_IMAGE_MODELS) break;
    }
    return out;
}

export async function storedAllowedIds(orgId: string | null | undefined): Promise<string[]> {
    if (!orgId) return [];
    return parseAllowedIds(await seams.configStore().getConfig(configKey(orgId)));
}

/** Store the organisation's choice; only configured ids are kept. Returns what was stored. */
export async function setAllowedIds(orgId: string, ids: readonly string[]): Promise<string[]> {
    const configured = new Set((await imageModelsForServer()).allowed.map((m) => m.id));
    const keep = parseAllowedIds([...ids]).filter((id) => configured.has(id));
    // Every configured model ticked is the same as none: store "all", so a model added later is allowed too.
    const stored = keep.length === configured.size ? [] : keep;
    await seams.configStore().setConfig(configKey(orgId), stored);
    return stored;
}

/** Store the platform selection as stable ids. An empty list means all configured models. */
export async function setServerAllowedIds(ids: readonly string[]): Promise<void> {
    await seams.configStore().setConfig(SERVER_KEY, [...ids]);
}

/** Which configured models the platform offers. An explicit selection survives provider changes. */
export async function imageModelsForServer() {
    const [all, stored] = await Promise.all([
        seams.imageModels().listImageModels(),
        seams.configStore().getConfig(SERVER_KEY),
    ]);
    const ids = parseAllowedIds(stored);
    return { all, allowed: ids.length ? all.filter((m) => ids.includes(m.id)) : all };
}

/** The server's allowed models, narrowed by any valid organisation selection. */
export async function imageModelsForOrg(orgId: string | null | undefined): Promise<{ all: ImageModelChoice[]; allowed: ImageModelChoice[]; restricted: boolean }> {
    const [server, ids] = await Promise.all([imageModelsForServer(), storedAllowedIds(orgId)]);
    // Assign short keys before filtering so a disabled deployment does not rename another model.
    const allChoices = imageModelChoices(server.all);
    const serverIds = new Set(server.allowed.map((m) => m.id));
    const all = allChoices.filter((m) => serverIds.has(m.id));
    const restricted = allChoices.some((m) => ids.includes(m.id));
    return { all, allowed: restricted ? all.filter((m) => ids.includes(m.id)) : all, restricted };
}

/** The models a member of `orgId` may use, with their keys (the organisation's default first). */
export async function allowedImageModels(orgId: string | null | undefined): Promise<ImageModelChoice[]> {
    return (await imageModelsForOrg(orgId)).allowed;
}
