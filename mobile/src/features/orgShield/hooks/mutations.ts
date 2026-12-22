/** The org shield's one write. Writes do not retry. */

import { useMutation, useQueryClient } from '@tanstack/react-query';

import { accessKeys } from '@/core/access';

import { saveShieldDoc } from '../api/endpoints';
import { ORG_SUMMARY_ROOT, orgShieldKeys } from '../api/keys';
import { readShieldDoc } from '../api/readers';
import type { ShieldSaveResult } from '../model/types';

/**
 * Save the edited fields. The server's response becomes the cached
 * document (with the clamps it reported), and the personal screen's summary
 * of the same row is refetched.
 */
export function useSaveShield(orgId: string | null) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (body: Record<string, unknown>): Promise<ShieldSaveResult> => {
            if (!orgId) return Promise.reject(new Error('No organisation'));
            return saveShieldDoc(orgId, body).then((result) => {
                if (!result.config || typeof result.config.enabled !== 'boolean'
                    || ('revision' in body && typeof result.config.revision !== 'string')) {
                    throw new Error('The saved policy could not be verified.');
                }
                return result;
            });
        },
        onSuccess: (result) => {
            if (!orgId) return;
            const stored = readShieldDoc({
                ...result.config,
                clamped_fields: result.clampedFields.length ? result.clampedFields : result.config?.clamped_fields,
                clamped_tier: result.clampedTier ?? result.config?.clamped_tier,
            });
            queryClient.setQueryData(orgShieldKeys.doc(orgId), stored);
            void queryClient.invalidateQueries({ queryKey: accessKeys.entitlementsRoot });
            void queryClient.invalidateQueries({ queryKey: ['chat', 'shield-status'] });
            void queryClient.invalidateQueries({ queryKey: [...ORG_SUMMARY_ROOT, orgId] });
        },
    });
}
