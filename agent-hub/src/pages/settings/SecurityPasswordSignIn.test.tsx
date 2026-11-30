import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

/**
 * Settings › Security, the password next to a work account: shown only when
 * the administrator allowed it, two-step verification first, the password
 * chosen only while signed in with the work account, and the way to use it
 * said in plain words afterwards.
 */

import SecurityPasswordSignIn from './SecurityPasswordSignIn';
import { renderWithClient } from '../../test/render';
import { jsonResponse } from '../../test/recordingFetch';

// The network is the seam: a stubbed global fetch answers /auth/password-signin.
const fetchMock: Mock = vi.fn();
const jsonRes = (body: object, status = 200) => jsonResponse(body, status);

const READY = {
    applies: true, allowed: true, passwordSet: false, setAt: null, secondFactor: true, authenticatorApp: true,
    ssoSession: true, recentSignIn: true, signInName: 'anna@example.com',
};

function serve(status: object, put: object = { success: true, signInName: 'anna@example.com' }) {
    fetchMock.mockImplementation(async (url: string, init?: { method?: string }) => {
        if (!String(url).includes('/auth/password-signin')) throw new Error(`unrouted call: ${url}`);
        if (init?.method === 'PUT') return jsonRes(put, 'code' in put ? 400 : 200);
        if (init?.method === 'DELETE') return jsonRes({ success: true });
        return jsonRes(status);
    });
}
const sent = (method: string) => fetchMock.mock.calls.filter((c) => c[1]?.method === method);

beforeEach(() => { cleanup(); vi.clearAllMocks(); vi.stubGlobal('fetch', fetchMock); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('SecurityPasswordSignIn', () => {
    it('shows nothing for a password account, or when the administrator did not allow it', async () => {
        serve({ ...READY, applies: false });
        const a = renderWithClient(<SecurityPasswordSignIn />);
        await waitFor(() => expect(fetchMock).toHaveBeenCalled());
        expect(a.container.textContent).toBe('');
        cleanup();
        serve({ ...READY, allowed: false });
        const b = renderWithClient(<SecurityPasswordSignIn />);
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
        expect(b.container.textContent).toBe('');
    });

    it('asks for two-step verification first, then for a work-account sign-in, before any form', async () => {
        serve({ ...READY, secondFactor: false });
        renderWithClient(<SecurityPasswordSignIn />);
        expect(await screen.findByText(/Step 1: set up two-step verification/)).toBeTruthy();
        expect(screen.queryByRole('form')).toBeNull();
        cleanup();
        serve({ ...READY, ssoSession: false });
        renderWithClient(<SecurityPasswordSignIn />);
        expect(await screen.findByText(/sign in with your work account/)).toBeTruthy();
        expect(screen.queryByRole('form')).toBeNull();
    });

    it('chooses the password with a code and says how to sign in with it', async () => {
        serve(READY);
        const user = userEvent.setup();
        const { container } = renderWithClient(<SecurityPasswordSignIn />);
        await screen.findByRole('form', { name: 'Choose a password' });
        const [pw, again] = container.querySelectorAll<HTMLInputElement>('input[type="password"]');
        await user.type(pw, 'A-long-enough-pass-1');
        await user.type(again, 'A-long-enough-pass-1');
        await user.type(screen.getByLabelText('Code from your authenticator app'), '123456');
        await user.click(screen.getByRole('button', { name: /Save password/ }));
        expect(await screen.findByRole('status')).toHaveProperty('textContent', expect.stringContaining('anna@example.com'));
        expect(JSON.parse(sent('PUT')[0][1].body)).toEqual({ password: 'A-long-enough-pass-1', code: '123456' });
    });

    it('turns password sign-in off', async () => {
        serve({ ...READY, passwordSet: true });
        const user = userEvent.setup();
        renderWithClient(<SecurityPasswordSignIn />);
        await user.click(await screen.findByRole('button', { name: /Turn off password sign-in/ }));
        await waitFor(() => expect(sent('DELETE')).toHaveLength(1));
    });

    it('says plainly when the code was wrong', async () => {
        serve(READY, { error: 'x', code: 'invalid_code' });
        const user = userEvent.setup();
        const { container } = renderWithClient(<SecurityPasswordSignIn />);
        await screen.findByRole('form', { name: 'Choose a password' });
        const [pw, again] = container.querySelectorAll<HTMLInputElement>('input[type="password"]');
        await user.type(pw, 'A-long-enough-pass-1');
        await user.type(again, 'A-long-enough-pass-1');
        await user.click(screen.getByRole('button', { name: /Save password/ }));
        expect((await screen.findByRole('alert')).textContent).toBe('That code is not right. Try a new code from your app.');
    });
});
