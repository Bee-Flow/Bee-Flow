// "Allow automations" for one encryption scope: a project, a Studio app, or the signed-in person's own data.
// On it, the server can open the scope's key for background work (automations, scheduled jobs, triggers);
// off, only members who are signed in can, and background work on that content stops with a notice.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiJson } from '@/api/typedRequest';

export interface ScopeEscrowView {
    /** The server can open this scope for background work. */
    allowAutomations: boolean;
    /** It cannot be switched off on this encryption tier (every tier but zero-knowledge). */
    fixed: boolean;
    tier: string;
    /** On because the content existed before this setting did (zero-knowledge only). */
    keptOn: boolean;
    /** The scope has no key yet. */
    pending: boolean;
}

export type EncryptionScope = { kind: 'project'; id: string } | { kind: 'app'; id: string } | { kind: 'me' };

export const scopeEncryptionKeys = {
    of: (scope: EncryptionScope) => ['scopeEncryption', scope.kind, scope.kind === 'me' ? '' : scope.id] as const,
};

function readView(scope: EncryptionScope): Promise<ScopeEscrowView> {
    if (scope.kind === 'project') return apiJson('GET /api/projects/{id}/encryption', { params: { id: scope.id } });
    if (scope.kind === 'app') return apiJson('GET /api/studio-apps/{id}/encryption', { params: { id: scope.id } });
    return apiJson('GET /api/me/encryption/automations');
}

function writeView(scope: EncryptionScope, allowAutomations: boolean): Promise<ScopeEscrowView> {
    const body = { allowAutomations };
    if (scope.kind === 'project') return apiJson('PUT /api/projects/{id}/encryption', { params: { id: scope.id }, body });
    if (scope.kind === 'app') return apiJson('PUT /api/studio-apps/{id}/encryption', { params: { id: scope.id }, body });
    return apiJson('PUT /api/me/encryption/automations', { body });
}

export function useScopeEscrowQuery(scope: EncryptionScope, enabled = true) {
    return useQuery<ScopeEscrowView>({
        queryKey: scopeEncryptionKeys.of(scope),
        queryFn: () => readView(scope),
        enabled,
        retry: false,
    });
}

export function useSetScopeEscrow(scope: EncryptionScope) {
    const qc = useQueryClient();
    return useMutation<ScopeEscrowView, Error, boolean>({
        mutationFn: (allowAutomations) => writeView(scope, allowAutomations),
        onSuccess: (view) => { qc.setQueryData(scopeEncryptionKeys.of(scope), view); },
    });
}
