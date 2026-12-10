import * as opaque from '@serenity-kit/opaque';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { PURPOSES, unwrapDek, wrapDek, wrapKeyFromExport } from '@shared/opaqueKeys/index.mjs';
import { setDemoTransport } from '@/utils/helpers';
import ChangePassword from './ChangePassword';

/**
 * Settings → Security → Change password, for an account on OPAQUE v2: the current password is proven
 * over OPAQUE (a `reauth` login finish), the key it opens is wrapped under the new password, and the
 * new registration goes to the server. Neither password reaches the server.
 *
 * The server is a fake in front of the real OPAQUE server code (@serenity-kit/opaque), so the
 * protocol runs end to end: after the change the new password opens the same key, the old one no
 * longer signs in.
 */

const USER = 'u-ann';
const OLD_PW = 'Birch-tunnel-3381!';
const NEW_PW = 'Velvet-signal-7745!';
const random = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));

interface Account { record: string; wrappedDEK: unknown }
let serverSetup = '';
let dek: Uint8Array = new Uint8Array(32);

/** A registration the way the browser makes it: the record, and the key wrapped under the export key. */
function register(password: string, key: Uint8Array): Account {
    const { clientRegistrationState, registrationRequest } = opaque.client.startRegistration({ password });
    const { registrationResponse } = opaque.server.createRegistrationResponse({ serverSetup, userIdentifier: USER, registrationRequest });
    const { registrationRecord, exportKey } = opaque.client.finishRegistration({ clientRegistrationState, registrationResponse, password });
    return { record: registrationRecord, wrappedDEK: wrapDek(key, wrapKeyFromExport(exportKey, PURPOSES.password), PURPOSES.password, random) };
}

/** The key a sign-in with `password` opens on `account`, or null when the password does not verify. */
function openWith(account: Account, password: string): Uint8Array | null {
    const { clientLoginState, startLoginRequest } = opaque.client.startLogin({ password });
    const { loginResponse } = opaque.server.startLogin({ serverSetup, userIdentifier: USER, registrationRecord: account.record, startLoginRequest });
    const done = opaque.client.finishLogin({ clientLoginState, loginResponse, password });
    return done ? unwrapDek(account.wrappedDEK, wrapKeyFromExport(done.exportKey, PURPOSES.password), PURPOSES.password) : null;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** The server's side of the OPAQUE routes, on one account; every request body is kept. */
function fakeServer(account: Account) {
    const seen: Array<{ path: string; body: Record<string, unknown> }> = [];
    const pending = new Map<string, string>();
    let reauthed = false;
    setDemoTransport(async (url, init) => {
        const path = new URL(String(url), 'http://local').pathname;
        const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
        seen.push({ path, body });
        switch (path) {
            case '/auth/opaque/status': return json({ kdfMode: 'opaque_v2' });
            case '/auth/user': return json({ user: { id: USER } });
            case '/auth/opaque/v2/login/start': {
                const { serverLoginState, loginResponse } = opaque.server.startLogin({
                    serverSetup, userIdentifier: String(body.username), registrationRecord: account.record, startLoginRequest: String(body.startLoginRequest),
                });
                pending.set('l1', serverLoginState);
                return json({ loginResponse, loginId: 'l1', wrappedDEK: account.wrappedDEK });
            }
            case '/auth/opaque/v2/login/finish': {
                const state = pending.get(String(body.loginId));
                if (!state) return json({ error: 'no login' }, 400);
                const done = opaque.server.finishLogin({ finishLoginRequest: String(body.finishLoginRequest), serverLoginState: state });
                if (!done) return json({ error: 'Invalid credentials' }, 401);
                reauthed = body.reauth === true;
                return json({ success: true });
            }
            case '/auth/opaque/v2/register/start': {
                const { registrationResponse } = opaque.server.createRegistrationResponse({ serverSetup, userIdentifier: USER, registrationRequest: String(body.registrationRequest) });
                return json({ registrationResponse });
            }
            case '/auth/opaque/v2/register/finish':
                if (!reauthed) return json({ error: 'Confirm your current password first.', code: 'reauth_required' }, 403);
                account.record = String(body.registrationRecord);
                account.wrappedDEK = body.wrappedDEK;
                return json({ success: true });
            default: throw new Error(`unrouted call: ${path}`);
        }
    });
    return { seen };
}

async function submit(current: string, next: string) {
    const user = userEvent.setup();
    const { container } = render(<ChangePassword />);
    await user.type(container.querySelector<HTMLInputElement>('input[autocomplete="current-password"]')!, current);
    const [newInput, confirmInput] = container.querySelectorAll<HTMLInputElement>('input[autocomplete="new-password"]');
    await user.type(newInput, next);
    await user.type(confirmInput, next);
    await user.click(screen.getByRole('button', { name: 'Update password' }));
}

beforeAll(async () => {
    await opaque.ready;
    serverSetup = opaque.server.createSetup();
});
afterEach(() => { cleanup(); setDemoTransport(null); });

describe('ChangePassword on OPAQUE v2', () => {
    it('wraps the same key under the new password, and neither password reaches the server', async () => {
        dek = random(32);
        const account = register(OLD_PW, dek);
        const { seen } = fakeServer(account);

        await submit(OLD_PW, NEW_PW);

        expect(await screen.findByText('Password changed successfully.')).toBeInTheDocument();
        expect(seen.map((s) => s.path)).not.toContain('/auth/change-password');
        expect(seen.find((s) => s.path === '/auth/opaque/v2/login/finish')?.body.reauth).toBe(true);
        for (const { body } of seen) {
            const sent = JSON.stringify(body);
            expect(sent).not.toContain(OLD_PW);
            expect(sent).not.toContain(NEW_PW);
        }
        expect(openWith(account, NEW_PW)).toEqual(dek);
        expect(openWith(account, OLD_PW)).toBeNull();
    });

    it('a wrong current password is refused on this device and nothing is registered', async () => {
        dek = random(32);
        const account = register(OLD_PW, dek);
        const before = account.record;
        const { seen } = fakeServer(account);

        await submit('Not-the-password-1!', NEW_PW);

        expect(await screen.findByText('Current password is incorrect')).toBeInTheDocument();
        expect(seen.map((s) => s.path)).not.toContain('/auth/opaque/v2/register/finish');
        expect(account.record).toBe(before);
        expect(openWith(account, OLD_PW)).toEqual(dek);
    });
});
