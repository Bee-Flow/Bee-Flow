import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { renderWithClient } from '@/test/render';
import CoworkPage from './CoworkPage';
import { COWORK_SHEET_PANELS } from './coworkSheetPanels';

const viewer = { id: 'bee-appearance' };
const key = 'cowork.2.view.' + viewer.id;

function serve({ preference = 'inherit', org = 'compact', refused = false, firstVisit = false, unreadable = false } = {}) {
    return stubRecordingFetch(({ url, method, body }) => {
        if (url.endsWith('/api/cowork/policy/mine')) return jsonResponse({ orbDefault: org });
        if (url.endsWith('/ai/user-settings')) {
            if (method === 'POST') {
                if (!refused && body && typeof body === 'object' && 'coworkOrb' in body) preference = String(body.coworkOrb);
                return jsonResponse({ success: !refused });
            }
            if (unreadable) return jsonResponse({}, 503);
            return jsonResponse({ coworkView: firstVisit ? null : 'orb', coworkOrb: preference });
        }
        return jsonResponse({});
    });
}

async function open() {
    await COWORK_SHEET_PANELS.settings.component.preload();
    localStorage.setItem(key, 'orb');
    const page = renderWithClient(<CoworkPage user={viewer} initialCoworkId="preferences" />);
    const user = userEvent.setup();
    await user.click(await screen.findByText('Appearance'));
    return { ...page, user };
}

afterEach(() => {
    localStorage.removeItem(key);
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
});

describe('Cowork appearance', () => {
    it('can hide the orb independently of the guided view, remember it on reload and return to the organisation default', async () => {
        const calls = serve();
        const first = await open();
        const box = await screen.findByRole('combobox', { name: 'Bee’s orb' });
        expect(box).toHaveDisplayValue('Follow default (Compact)');
        expect(screen.getByTestId('cowork-page')).toHaveAttribute('data-orb', 'compact');
        expect(first.container.querySelector('.cowork-orb canvas')).toBeInTheDocument();
        await first.user.selectOptions(box, 'off');
        await screen.findByText('Appearance saved.');
        expect(first.container.querySelector('canvas')).toBeNull();
        first.unmount();
        const next = await open();
        const again = await screen.findByRole('combobox', { name: 'Bee’s orb' });
        expect(again).toHaveValue('off');
        expect(next.container.querySelector('canvas')).toBeNull();
        await next.user.selectOptions(again, 'inherit');
        await waitFor(() => expect(screen.getByTestId('cowork-page')).toHaveAttribute('data-orb', 'compact'));
        expect(next.container.querySelector('.cowork-orb canvas')).toBeInTheDocument();
        expect(calls.filter(c => c.method === 'POST').map(c => c.body)).toEqual([{ coworkOrb: 'off' }, { coworkOrb: 'inherit' }]);
    });

    it('keeps the previous appearance and reports a refused save', async () => {
        serve({ preference: 'large', org: 'off', refused: true });
        const { user } = await open();
        const box = await screen.findByRole('combobox', { name: 'Bee’s orb' });
        await user.selectOptions(box, 'auto');
        expect(await screen.findByRole('alert')).toHaveTextContent('That did not save.');
        expect(box).toHaveValue('large');
        expect(screen.getByTestId('cowork-page')).toHaveAttribute('data-orb', 'large');
    });

    it('offers retry instead of overwriting an unreadable choice', async () => {
        const calls = serve({ unreadable: true });
        const { user } = await open();
        expect(screen.queryByRole('combobox', { name: 'Bee’s orb' })).toBeNull();
        await user.click(await screen.findByRole('button', { name: 'Try again' }));
        await waitFor(() => expect(calls.filter(c => c.url.endsWith('/ai/user-settings'))).toHaveLength(2));
        expect(calls.some(c => c.method === 'POST')).toBe(false);
    });

    it('can show the introduction with its text and controls alone', async () => {
        serve({ org: 'off', firstVisit: true });
        const { container } = renderWithClient(<CoworkPage user={viewer} />);
        expect(await screen.findByText('Meet Bee')).toBeVisible();
        expect(await screen.findByRole('button', { name: 'Skip intro' })).toBeVisible();
        expect(container.querySelector('.cowork-orb')).toBeNull();
    });
});
