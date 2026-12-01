/**
 * What a client needs to offer image generation to one user: the models their
 * organisation allows (short key as `id`, a plain label: never a deployment
 * name), whether there is any, and (when an image limit applies to them) the
 * limits and what is used. Part of GET /ai/user-settings. The chat itself has
 * no model picker: the AI chooses per request (core/tools/imageGenTool.js);
 * the icon generator still offers the list.
 */

import type { ImageProvider } from './imageModels.mts';
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type ImageModelChoice = { id: string; label: string; provider: ImageProvider };
type Quota = { limits: Record<string, number>; used: Record<string, number> } | null;
type Allowed = { key: string; label: string; provider: ImageProvider };

const allowedModels = () => nodeRequire('./imageAllowedModels.mts') as { allowedImageModels(orgId: string | null | undefined): Promise<Allowed[]> };
const imageQuota = () => nodeRequire('../entitlements/imageQuota.mts') as { getImageQuota(userId: string): Promise<Quota> };
const bestEffort = () => nodeRequire('../../utils/bestEffort') as { fallback<T>(label: string, err: unknown, value: T): T };

export async function imageSettingsFor(userId: string, orgId: string | null = null): Promise<{ imageModels: ImageModelChoice[]; hasImageGen: boolean; imageQuota: Quota }> {
    const models = (await allowedModels().allowedImageModels(orgId)).map((c) => ({ id: c.key, label: c.label, provider: c.provider }));
    // Best effort: the composer must still load when the count cannot be read
    // (the generation itself checks again, and fails closed).
    const quota = models.length > 0
        ? await imageQuota().getImageQuota(userId).catch((err) => bestEffort().fallback('core/media/imageSettings:quota', err, null))
        : null;
    return { imageModels: models, hasImageGen: models.length > 0, imageQuota: quota };
}
