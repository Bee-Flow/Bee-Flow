import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type React from 'react';
import { withQueryClient } from '@/test/queryWrapper';
import LicenseContext from '@/components/licensing/LicenseContext';

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock('@/utils/helpers', () => ({ API_BASE: '/api', authFetch }));
vi.mock('@/components/shared/Toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
// The backfill card has its own tests; here it only has to be there or not.
vi.mock('./EncryptExistingData', () => ({ default: () => <div data-testid="encrypt-existing" /> }));

import OrgEncryptionEditor from './OrgEncryptionEditor';

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });
const SETTINGS = {
    tier: 'none',
    tierOptions: [
        { tier: 'none', selectable: true },
        { tier: 'managed', selectable: true },
        { tier: 'zk', selectable: true },
    ],
};

function puts() {
    return authFetch.mock.calls.filter(([, o]) => o?.method === 'PUT').map(([, o]) => JSON.parse(o.body));
}

beforeEach(() => {
    authFetch.mockReset();
    authFetch.mockImplementation(async (_u: string, o?: { method?: string }) => (o?.method === 'PUT' ? json({}) : json(SETTINGS)));
});

describe('OrgEncryptionEditor', () => {
    it('offers "do not index encrypted sources", with the default of the level, and saves a choice', async () => {
        authFetch.mockImplementation(async (u: string, o?: { method?: string }) => {
            if (String(u).endsWith('/encryption/kb-sources')) return json(o?.method === 'PUT' ? { skip: true, isDefault: false } : { skip: false, isDefault: true });
            return o?.method === 'PUT' ? json({}) : json(SETTINGS);
        });
        const user = userEvent.setup();
        render(withQueryClient(<OrgEncryptionEditor orgId="o1" />));
        const toggle = await screen.findByRole('switch', { name: 'Do not index encrypted sources' });
        expect(toggle).not.toBeChecked();
        expect(screen.getByText(/default for your level applies/)).toBeInTheDocument();
        await user.click(toggle);
        await waitFor(() => expect(puts()).toContainEqual({ skip: true }));
        await waitFor(() => expect(toggle).toBeChecked());
    });

    it('heads its tier block itself and leaves the page title to the dashboard frame', async () => {
        render(withQueryClient(<OrgEncryptionEditor orgId="o1" />));
        // The frame's page title is the only h1; the panel's own headings start at h2.
        expect(await screen.findByRole('heading', { level: 2, name: 'Encryption level' })).toBeInTheDocument();
        expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    });

    it('keeps Save off until another tier is chosen, and Cancel puts the stored tier back', async () => {
        const user = userEvent.setup();
        render(withQueryClient(<OrgEncryptionEditor orgId="o1" />));
        const save = await screen.findByRole('button', { name: 'Save' });
        expect(save).toBeDisabled();
        await user.click(screen.getByRole('radio', { name: /Managed/ }));
        expect(save).toBeEnabled();
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(screen.getByRole('radio', { name: /Off/ })).toHaveAttribute('aria-checked', 'true');
        expect(save).toBeDisabled();
    });

    it('saves the chosen tier', async () => {
        const user = userEvent.setup();
        render(withQueryClient(<OrgEncryptionEditor orgId="o1" />));
        await user.click(await screen.findByRole('radio', { name: /Managed/ }));
        await user.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(puts()).toEqual([{ tier: 'managed' }]));
    });

    it('says a refused save failed and offers a retry, rather than keep showing the last save', async () => {
        const user = userEvent.setup();
        render(withQueryClient(<OrgEncryptionEditor orgId="o1" />));
        await user.click(await screen.findByRole('radio', { name: /Managed/ }));
        await user.click(screen.getByRole('button', { name: 'Save' }));
        expect(await screen.findByText(/Saved/)).toBeInTheDocument();

        authFetch.mockImplementation(async (_u: string, o?: { method?: string }) => (o?.method === 'PUT'
            ? json({ error: 'not_allowed', message: 'Not allowed' }, 403)
            : json(SETTINGS)));
        await user.click(screen.getByRole('button', { name: /More options/ }));
        await user.click(screen.getByRole('radio', { name: /Zero-knowledge/ }));
        await user.click(screen.getByRole('button', { name: 'Save' }));
        expect(await screen.findByRole('button', { name: /retry/i })).toBeInTheDocument();
        expect(screen.queryByText(/^Saved/)).not.toBeInTheDocument();
    });

    it('warns before a switch to zero-knowledge signs everyone out', async () => {
        const user = userEvent.setup();
        render(withQueryClient(<OrgEncryptionEditor orgId="o1" />));
        await user.click(await screen.findByRole('button', { name: /More options/ }));
        await user.click(screen.getByRole('radio', { name: /Zero-knowledge/ }));
        expect(screen.getByRole('alert')).toHaveTextContent(/sign out everyone/);
    });
});

// Managed is the recommended step: the page says where the organisation stands, marks Managed as
// recommended, keeps Zero-knowledge behind "More options", switches to Managed in one action that also
// encrypts what was stored before (checked by default), and on a self-hosted server says where the key lives.

type LicenseValue = React.ComponentProps<typeof LicenseContext.Provider>['value'];
const settingsOf = (tier: string) => ({
    tier,
    tierOptions: [{ tier: 'none', selectable: true }, { tier: 'managed', selectable: true }, { tier: 'zk', selectable: true }],
});
let stored = 'none';

const calls = (method: string, part: string) => authFetch.mock.calls
    .filter(([u, o]) => (o?.method || 'GET') === method && String(u).includes(part))
    .map(([, o]) => JSON.parse(o.body));

function mount(mode: 'cloud' | 'self-hosted' = 'cloud') {
    const license = { deploymentMode: mode } as unknown as LicenseValue;
    return render(withQueryClient(<LicenseContext.Provider value={license}><OrgEncryptionEditor orgId="o1" /></LicenseContext.Provider>));
}

describe('OrgEncryptionEditor: Managed is the recommended step', () => {
    beforeEach(() => {
        stored = 'none';
        authFetch.mockReset();
        authFetch.mockImplementation(async (u: string, o?: { method?: string; body?: string }) => {
            if (String(u).includes('/backfill')) return json({ status: o?.method === 'POST' ? 'running' : 'idle', dryRun: false, startedAt: null, finishedAt: null, surfaces: {}, error: null });
            if (o?.method === 'PUT') { stored = JSON.parse(o.body || '{}').tier; return json({}); }
            return json(settingsOf(stored));
        });
    });

    it('says encryption is off, marks Managed as recommended and keeps Zero-knowledge behind More options', async () => {
        mount();
        expect(await screen.findByTestId('encryption-status')).toHaveTextContent('Encryption is off');
        expect(screen.getByRole('radio', { name: /Managed/ })).toHaveTextContent('Recommended');
        expect(screen.queryByRole('radio', { name: /Zero-knowledge/ })).toBeNull();
        await userEvent.setup().click(screen.getByRole('button', { name: /More options/ }));
        expect(screen.getByRole('radio', { name: /Zero-knowledge/ })).toBeInTheDocument();
    });

    it('switches to Managed in one action and also encrypts what was stored before', async () => {
        const user = userEvent.setup();
        mount();
        await user.click(await screen.findByRole('button', { name: 'Switch to Managed' }));
        expect(screen.getByRole('checkbox', { name: /Also encrypt what was stored before/ })).toBeChecked();
        await user.click(screen.getAllByRole('button', { name: 'Switch to Managed' }).at(-1) as HTMLElement);
        await waitFor(() => expect(calls('PUT', '/encryption')).toEqual([{ tier: 'managed' }]));
        await waitFor(() => expect(calls('POST', '/backfill')).toEqual([{ dryRun: false }]));
        expect(await screen.findByText(/Encryption is on: Managed/)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Switch to Managed' })).toBeNull();
    });

    it('leaves existing data alone when the admin unticks it', async () => {
        const user = userEvent.setup();
        mount();
        await user.click(await screen.findByRole('button', { name: 'Switch to Managed' }));
        await user.click(screen.getByRole('checkbox', { name: /Also encrypt what was stored before/ }));
        await user.click(screen.getAllByRole('button', { name: 'Switch to Managed' }).at(-1) as HTMLElement);
        await waitFor(() => expect(calls('PUT', '/encryption')).toEqual([{ tier: 'managed' }]));
        expect(calls('POST', '/backfill')).toEqual([]);
    });

    it('on a self-hosted server says where the Managed key lives', async () => {
        stored = 'managed';
        mount('self-hosted');
        expect(await screen.findByTestId('encryption-key-note')).toHaveTextContent('MASTER_ENCRYPTION_KEY');
        expect(screen.getByTestId('encryption-status')).toHaveTextContent('Encryption is on: Managed');
    });
});
