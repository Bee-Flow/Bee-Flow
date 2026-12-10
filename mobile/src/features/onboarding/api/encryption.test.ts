/**
 * The encryption PIN's two paths (encryption.ts): OPAQUE v2 first, the legacy routes as the
 * fallback, and the move a legacy unlock offers.
 *
 * The OPAQUE protocol itself is stubbed (its own interop test runs it against the server's
 * library); what is pinned here is where each answer sends the phone, and what it sends.
 */

import { api, ApiError } from '@/core/api/client';
import * as opaque from '@/core/crypto/opaque';
import { PURPOSES, unwrapDek, wrapKeyFromExport } from '@/core/crypto/opaqueKeys';

import { unlockEncryptionPin } from './encryption';

// An export key as the protocol hands it over (base64, 64 bytes).
const exportKey = Buffer.from(Array.from({ length: 64 }, (_, i) => i)).toString('base64');

let post: jest.SpyInstance;
beforeEach(() => {
    jest.restoreAllMocks();
    post = jest.spyOn(api, 'post');
    jest.spyOn(opaque, 'startLoginAsync').mockResolvedValue({ clientLoginState: 'state', startLoginRequest: 'start' });
    jest.spyOn(opaque, 'finishLoginAsync').mockResolvedValue(null);
    jest.spyOn(opaque, 'startRegistrationAsync').mockResolvedValue({ clientRegistrationState: 'state', registrationRequest: 'request' });
    jest.spyOn(opaque, 'finishRegistrationAsync').mockResolvedValue({ registrationRecord: 'record', exportKey, serverStaticPublicKey: 'key' });
});

/** Answer each path with `routes[path]`: a value, or an error to throw. */
function serve(routes: Record<string, unknown>) {
    post.mockImplementation(async (path: string) => {
        const answer = routes[path];
        if (answer instanceof Error) throw answer;
        if (answer === undefined) throw new ApiError(`unrouted ${path}`, { status: 404 });
        return answer;
    });
}
const bodySentTo = (path: string) => post.mock.calls.find(([p]: [string]) => p === path)?.[1];

describe('unlocking the PIN', () => {
    it('falls back to the legacy route when the OPAQUE route refuses (as the first version answers now: 410)', async () => {
        serve({
            '/auth/opaque/v2/pin/login/start': new ApiError('This sign-in method was replaced.', { status: 410 }),
            '/auth/sso-encryption-unlock': { success: true },
        });
        await expect(unlockEncryptionPin('123456')).resolves.toEqual({ dek: null, needsSetup: false, mode: 'legacy' });
        expect(bodySentTo('/auth/sso-encryption-unlock')).toEqual({ pin: '123456' });
    });

    it('sends a PIN still checked by the server to the legacy route, and moves it when offered', async () => {
        const dek = Buffer.alloc(32, 7).toString('base64');
        serve({
            '/auth/opaque/v2/pin/login/start': { legacy: true },
            '/auth/sso-encryption-unlock': { success: true, opaqueMigration: { dek } },
            '/auth/opaque/v2/pin/register/start': { registrationResponse: 'response' },
            '/auth/opaque/v2/pin/register/finish': { success: true },
        });
        await expect(unlockEncryptionPin('123456')).resolves.toEqual({ dek, needsSetup: false, mode: 'opaque' });

        const finish = bodySentTo('/auth/opaque/v2/pin/register/finish');
        // The same key under the PIN; the recovery wrap stays as it is.
        const opened = unwrapDek(finish.wrappedDEK, wrapKeyFromExport(exportKey, PURPOSES.pin), PURPOSES.pin);
        expect(Buffer.from(opened as Uint8Array).toString('base64')).toBe(dek);
        expect(finish).not.toHaveProperty('recoveryWrappedDEK');
        expect(finish).not.toHaveProperty('sessionDek');
    });

    it('still unlocks when the move fails; the next unlock offers it again', async () => {
        serve({
            '/auth/opaque/v2/pin/login/start': { legacy: true },
            '/auth/sso-encryption-unlock': { success: true, opaqueMigration: { dek: Buffer.alloc(32, 7).toString('base64') } },
            '/auth/opaque/v2/pin/register/start': new ApiError('Too many requests', { status: 429 }),
        });
        await expect(unlockEncryptionPin('123456')).resolves.toEqual({ dek: null, needsSetup: false, mode: 'legacy' });
    });
});
