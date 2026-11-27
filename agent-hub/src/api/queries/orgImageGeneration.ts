// The image generation of ONE organisation (the admin dashboard's chosen one):
// which image models its members may use, by short key and plain label (never
// a deployment name), and its default image limit per member. GET/PUT
// /ai/config/org-image-generation, for an admin of that organisation or a
// platform admin (server: routes/ai/config/imageGenerationRoute.mts).

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiJson } from '@/api/typedRequest';
import type { ImageLimits } from '@/utils/imageLimits';

export interface OrgImageModel {
    key: string;
    label: string;
    provider: 'google' | 'azure';
    allowed: boolean;
}

/** The answer. Typed here until the generated API types carry responses. */
export interface OrgImageGeneration {
    orgId: string;
    models: OrgImageModel[];
    /** False when every model is allowed (nothing narrowed). */
    restricted: boolean;
    orgLimits: ImageLimits | null;
}

const orgImageGenerationKey = (orgId: string | null | undefined) => ['org-image-generation', orgId ?? null] as const;

export function useOrgImageGeneration(orgId: string | null | undefined) {
    return useQuery<OrgImageGeneration, Error>({
        queryKey: orgImageGenerationKey(orgId),
        queryFn: () => apiJson<'GET /ai/config/org-image-generation', OrgImageGeneration>(
            'GET /ai/config/org-image-generation', { query: { orgId: String(orgId) } },
        ),
        enabled: !!orgId,
        staleTime: 60_000,
        retry: false,
    });
}

/** Store the models the organisation's members may use, by key. */
export function useSaveOrgImageModels(orgId: string | null | undefined) {
    const client = useQueryClient();
    return useMutation<OrgImageGeneration, Error, string[]>({
        mutationFn: (allowedModels) => apiJson<'PUT /ai/config/org-image-generation', OrgImageGeneration>(
            'PUT /ai/config/org-image-generation', { body: { ...(orgId ? { orgId } : {}), allowedModels } },
        ),
        onSuccess: (data) => { client.setQueryData(orgImageGenerationKey(orgId), data); },
    });
}
