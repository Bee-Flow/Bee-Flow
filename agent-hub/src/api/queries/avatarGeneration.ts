// A generated avatar (Settings → Account): POST /ai/avatar/generate answers a preview as a data: URL,
// stored only when the person picks "Use this" (through /auth/update-profile, like an uploaded photo).
// Offered under the same condition as the chat composer's Image switch: an image model is set up for
// this person and the organisation allows image generation. The server checks this again on every call.

import { type ApiBody, apiJson } from '@/api/typedRequest';
import { useComposerOrgSettings } from './composerSettings';

export type AvatarRequest = ApiBody<'POST /ai/avatar/generate'>;

export async function generateAvatar(body: AvatarRequest): Promise<string> {
    const { image } = await apiJson<'POST /ai/avatar/generate', { image: string }>('POST /ai/avatar/generate', { body });
    return image;
}

/** The generate call when image generation is available to this person, else null. */
export function useAvatarGeneration(): typeof generateAvatar | null {
    const { hasImageGen, orgEnabledIntegrations } = useComposerOrgSettings();
    const orgAllows = !orgEnabledIntegrations || orgEnabledIntegrations.includes('image-gen');
    return hasImageGen && orgAllows ? generateAvatar : null;
}
