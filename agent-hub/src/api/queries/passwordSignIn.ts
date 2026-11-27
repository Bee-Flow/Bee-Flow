// The password next to a work account (server auth/login/altPasswordRoutes.mts):
// GET /auth/password-signin (what Settings › Security shows), PUT to choose the
// password, DELETE to remove it. A refusal throws an Error carrying the
// server's `code`, which the card turns into a sentence.

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { API_BASE, errorBody, mutate, RefusedError } from '../mutate';

export interface PasswordSignInStatus {
    /** An account an identity provider created: the card exists at all. */
    applies: boolean;
    /** The administrator allowed password sign-in for this person. */
    allowed: boolean;
    passwordSet: boolean;
    setAt: string | null;
    secondFactor: boolean;
    authenticatorApp: boolean;
    /** This session was signed in through the identity provider. */
    ssoSession: boolean;
    recentSignIn: boolean;
    signInName: string | null;
}

const ENDPOINT = `${API_BASE}/auth/password-signin`;
export const PASSWORD_SIGNIN_QUERY_KEY = ['auth', 'passwordSignIn'] as const;

/** Throws an Error with the server's `code` for a refusal. */
async function send(init?: Parameters<typeof mutate>[1]): Promise<Response> {
    try {
        return await mutate(ENDPOINT, init);
    } catch (err) {
        if (!(err instanceof RefusedError)) throw err;
        const body = (errorBody(err) ?? {}) as { error?: string; code?: string };
        throw Object.assign(new Error(body.error || 'Request failed'), { code: body.code });
    }
}

export function usePasswordSignInStatus() {
    return useQuery<PasswordSignInStatus>({
        queryKey: PASSWORD_SIGNIN_QUERY_KEY,
        staleTime: 0,
        retry: false,
        queryFn: async () => (await (await send()).json()) as PasswordSignInStatus,
    });
}

export function usePasswordSignInRefresh() {
    const client = useQueryClient();
    return () => client.invalidateQueries({ queryKey: PASSWORD_SIGNIN_QUERY_KEY });
}

export async function choosePassword(body: { password: string; code?: string }): Promise<{ signInName?: string }> {
    const res = await send({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return (await res.json()) as { signInName?: string };
}

export async function removePassword(): Promise<void> {
    await send({ method: 'DELETE' });
}
