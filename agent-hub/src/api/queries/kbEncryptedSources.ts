// "Do not index encrypted sources" of an organisation (GET/PUT /auth/organizations/:id/encryption/kb-sources):
// whether a knowledge base takes in new sources from encrypted surfaces (meetings).

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/api/typedRequest';

export interface KbEncryptedSources {
    /** Is a new source from an encrypted surface kept out of the knowledge bases? */
    skip: boolean;
    /** True while no admin chose: the default (off on Managed, on on zero-knowledge) applies. */
    isDefault: boolean;
}

const key = (orgId: string) => ['org-kb-encrypted-sources', orgId] as const;

export function useKbEncryptedSources(orgId: string) {
    return useQuery<KbEncryptedSources>({
        queryKey: key(orgId),
        enabled: !!orgId,
        retry: false,
        queryFn: async () => (await apiRequest('GET /auth/organizations/{id}/encryption/kb-sources', { params: { id: orgId } })).json(),
    });
}

export function useSaveKbEncryptedSources(orgId: string) {
    const client = useQueryClient();
    return useMutation({
        mutationFn: async (skip: boolean): Promise<KbEncryptedSources> =>
            (await apiRequest('PUT /auth/organizations/{id}/encryption/kb-sources', { params: { id: orgId }, body: { skip } })).json(),
        onSuccess: (data) => { client.setQueryData(key(orgId), data); },
    });
}
