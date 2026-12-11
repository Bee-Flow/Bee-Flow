import type { ApiOperations } from './apiTypes.generated';
import { apiFetch } from './typedRequest';
import { API_BASE, authFetch } from '../utils/helpers';

// The read requests the login hooks make from their effects. They live here,
// apart from the hooks, so that the request and the effect stay separate things.

export const getSetupStatus = () => authFetch(`${API_BASE}/auth/setup-status`);

export const getPublicOrganizations = () => authFetch(`${API_BASE}/auth/organizations/public`);

export const getPublicPlans = (signal: AbortSignal) => authFetch(`${API_BASE}/billing/public-plans`, { signal });

export const getPendingInvite = () => authFetch(`${API_BASE}/auth/pending-invite`);

export const getInviteByToken = (token: string) => authFetch(`${API_BASE}/auth/invite/${token}`);

export const getAuthUser = () => authFetch(`${API_BASE}/auth/user`);

// The write requests of the login screen. The bodies carry secrets (password,
// MFA code, reset token); they are built here from the arguments and go nowhere else.
// Each one that carries a secret, or is answered with one, goes through the transport
// seal (api/pqSeal.ts) under the route id the server mounted it with.

export const postSetup = (password: string) => apiFetch('POST /auth/setup', { body: { password }, sealed: 'auth.setup' });

// `loginAttemptId`: the OPAQUE try that came first already counted this attempt (pages/login/passwordSignIn.ts).
export const postAdminLogin = (username: string, password: string, loginAttemptId?: string) => apiFetch('POST /auth/admin-login', {
    body: { username, password, ...(loginAttemptId ? { loginAttemptId } : {}) },
    sealed: 'auth.admin-login',
});

export const postMfaVerifyLogin = (code: string) => apiFetch('POST /auth/mfa/verify-login', { body: { code }, sealed: 'auth.mfa-verify-login' });

export const postForgotPassword = (email: string) => authFetch(`${API_BASE}/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email })
    });

// A link without a token is sent as it is: the server refuses it in its own words.
export const postResetPassword = (token: string | null, newPassword: string) => apiFetch('POST /auth/reset-password', {
    body: { token: token as string, newPassword },
    sealed: 'auth.reset-password',
});

// The wizard builds the body field by field (pages/login/useSignupActions.ts); the server's schema is the check.
export const postSignup = (body: Record<string, unknown>) => apiFetch('POST /auth/signup', {
    body: body as ApiOperations['POST /auth/signup']['body'],
    sealed: 'auth.signup',
});

export const postResendVerification = (email: string) => authFetch(`${API_BASE}/auth/resend-verification`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
});
