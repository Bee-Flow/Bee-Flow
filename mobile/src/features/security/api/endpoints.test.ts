/**
 * Changing the password (endpoints.ts changePassword): an account on OPAQUE v2 changes it on the
 * phone, the way agent-hub does (src/lib/opaque.ts changeOpaquePassword). The current password is
 * proven over OPAQUE with a `reauth` finish, the key it opens is wrapped under the new password's
 * export key, and neither password is sent. Any other account takes the password route.
 *
 * The OPAQUE protocol itself is stubbed (its own interop test runs it against the server's
 * library); the key wrapping is the real shared code.
 */

import { api, ApiError } from '@/core/api/client';
import * as opaque from '@/core/crypto/opaque';
import { PURPOSES, unwrapDek, wrapDek, wrapKeyFromExport } from '@/core/crypto/opaqueKeys';

import { changePassword } from './endpoints';

const OLD_PW = 'Birch-tunnel-3381!';
const NEW_PW = 'Velvet-signal-7745!';
// Export keys as the protocol hands them over (base64, 64 bytes): one per password.
const exportOf = (seed: number) => Buffer.from(Array.from({ length: 64 }, (_, i) => (i + seed) % 256)).toString('base64');
const OLD_EXPORT = exportOf(1);
const NEW_EXPORT = exportOf(99);
const DEK = new Uint8Array(32).fill(7);

let post: jest.SpyInstance;
let get: jest.SpyInstance;
beforeEach(() => {
    jest.restoreAllMocks();
    post = jest.spyOn(api, 'post');
    get = jest.spyOn(api, 'get');
    jest.spyOn(opaque, 'startLoginAsync').mockResolvedValue({ clientLoginState: 'state', startLoginRequest: 'start' });
    jest.spyOn(opaque, 'startRegistrationAsync').mockResolvedValue({ clientRegistrationState: 'state', registrationRequest: 'request' });
    jest.spyOn(opaque, 'finishRegistrationAsync').mockResolvedValue({ registrationRecord: 'record', exportKey: NEW_EXPORT, serverStaticPublicKey: 'key' });
});

/** The current password verifies on the phone (`true`) or does not. */
function currentPasswordOpens(opens: boolean) {
    jest.spyOn(opaque, 'finishLoginAsync').mockResolvedValue(opens
        ? { finishLoginRequest: 'finish', sessionKey: 'session', exportKey: OLD_EXPORT, serverStaticPublicKey: 'key' }
        : null);
}

/** Answer each path with `routes[path]`: a value, or an error to throw. */
function serve(routes: Record<string, unknown>) {
    const answer = async (path: string) => {
        const value = routes[path];
        if (value instanceof Error) throw value;
        if (value === undefined) throw new ApiError(`unrouted ${path}`, { status: 404 });
        return value;
    };
    post.mockImplementation(answer);
    get.mockImplementation(answer);
}
const bodySentTo = (path: string) => post.mock.calls.find(([p]: [string]) => p === path)?.[1];
const opaqueAccount = () => ({
    '/auth/opaque/status': { kdfMode: 'opaque_v2' },
    '/auth/user': { authenticated: true, user: { id: 'u-ann', username: 'ann' } },
    '/auth/opaque/v2/login/start': {
        loginResponse: 'response', loginId: 'l1',
        wrappedDEK: wrapDek(DEK, wrapKeyFromExport(OLD_EXPORT, PURPOSES.password), PURPOSES.password),
    },
    '/auth/opaque/v2/login/finish': { success: true },
    '/auth/opaque/v2/register/start': { registrationResponse: 'response' },
    '/auth/opaque/v2/register/finish': { success: true },
});

describe('changing the password', () => {
    it('on OPAQUE: proves the current password with a reauth finish and wraps the same key under the new one', async () => {
        serve(opaqueAccount());
        currentPasswordOpens(true);

        await changePassword(OLD_PW, NEW_PW);

        expect(bodySentTo('/auth/opaque/v2/login/start')).toEqual({ username: 'u-ann', startLoginRequest: 'start' });
        expect(bodySentTo('/auth/opaque/v2/login/finish')).toEqual({ loginId: 'l1', finishLoginRequest: 'finish', reauth: true });
        const finish = bodySentTo('/auth/opaque/v2/register/finish');
        expect(finish.registrationRecord).toBe('record');
        const opened = unwrapDek(finish.wrappedDEK, wrapKeyFromExport(NEW_EXPORT, PURPOSES.password), PURPOSES.password);
        expect(Array.from(opened as Uint8Array)).toEqual(Array.from(DEK));
        expect(post.mock.calls.map(([p]: [string]) => p)).not.toContain('/auth/change-password');
        for (const [, body] of post.mock.calls) {
            expect(JSON.stringify(body)).not.toContain(OLD_PW);
            expect(JSON.stringify(body)).not.toContain(NEW_PW);
        }
        expect(post.mock.calls.find(([, , opts]: [string, unknown, { sealed?: string }]) => !opts?.sealed)).toBeUndefined();
    });

    it('on OPAQUE: a wrong current password is refused on the phone, and nothing is registered', async () => {
        serve(opaqueAccount());
        currentPasswordOpens(false);

        await expect(changePassword('Not-the-password-1!', NEW_PW)).rejects.toMatchObject({ status: 401, message: 'Current password is incorrect' });
        expect(bodySentTo('/auth/opaque/v2/login/finish')).toBeUndefined();
        expect(bodySentTo('/auth/opaque/v2/register/finish')).toBeUndefined();
        expect(bodySentTo('/auth/change-password')).toBeUndefined();
    });

    it('a refused reauth stops the change before anything is registered', async () => {
        serve({ ...opaqueAccount(), '/auth/opaque/v2/login/finish': new ApiError('Too many requests', { status: 429 }) });
        currentPasswordOpens(true);

        await expect(changePassword(OLD_PW, NEW_PW)).rejects.toMatchObject({ status: 429 });
        expect(bodySentTo('/auth/opaque/v2/register/start')).toBeUndefined();
    });

    it('an account not on OPAQUE (or a server without it) takes the sealed password route', async () => {
        for (const status of [{ kdfMode: 'legacy_argon2' }, new ApiError('Not found', { status: 404 })]) {
            post.mockReset();
            serve({ '/auth/opaque/status': status, '/auth/change-password': { success: true } });
            await changePassword(OLD_PW, NEW_PW);
            expect(post).toHaveBeenCalledWith('/auth/change-password', { oldPassword: OLD_PW, newPassword: NEW_PW }, { sealed: 'auth.change-password' });
        }
    });
});
