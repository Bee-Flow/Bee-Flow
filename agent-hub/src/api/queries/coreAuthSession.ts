// The session reads and the logout call behind AuthedApp's boot, login and
// logout. Thin on purpose: each returns the raw Response (or rejects) exactly
// as authFetch does, because the callers decide what a non-ok answer or a
// network failure means (the boot path treats them differently).

import { useQuery } from '@tanstack/react-query';
import { API_BASE, authFetch } from '../../utils/helpers';

/** GET /auth/setup-status (available without a session). */
export function fetchSetupStatus(): Promise<Response> {
    return authFetch(`${API_BASE}/auth/setup-status`);
}

/** GET /auth/user, never from the HTTP cache (the NC onboarding flag flips server-side). */
export function fetchAuthUser(signal?: AbortSignal): Promise<Response> {
    return authFetch(`${API_BASE}/auth/user`, { cache: 'no-store', signal });
}

/** Watch only the waiting session, while its screen is open. */
export function useApprovalSessionQuery(userId: string | undefined) {
    return useQuery({
        queryKey: ['auth', 'approval-session', userId],
        enabled: !!userId,
        staleTime: 0,
        gcTime: 0,
        retry: false,
        refetchOnWindowFocus: true,
        refetchInterval: 15_000,
        queryFn: async ({ signal }) => {
            const res = await fetchAuthUser(signal);
            if (res.status === 401) return 'signed-out';
            if (!res.ok) throw new Error(`Could not check account approval (${res.status})`);
            const data: { authenticated?: boolean; user?: { id?: string }; pendingApproval?: boolean } | null = await res.json();
            if (data?.authenticated === false) return 'signed-out';
            if (data?.authenticated === true && data.user?.id === userId && data.pendingApproval === false) return 'approved';
            return 'waiting';
        },
    });
}

/** GET /auth/my-permissions. */
export function fetchMyPermissions(): Promise<Response> {
    return authFetch(`${API_BASE}/auth/my-permissions`);
}

/** GET the connector's bootstrap diagnostics (admin-only; 404s in standalone mode). */
export function fetchSetupDiagnostics(): Promise<Response> {
    return authFetch(`${API_BASE}/setup/diagnostics`, { cache: 'no-store' });
}

/** POST /auth/logout. */
export function postLogout(): Promise<Response> {
    return authFetch(`${API_BASE}/auth/logout`, { method: 'POST' });
}
