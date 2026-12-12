// "Set it up yourself" (./NewAssignment.tsx) against a recording fetch: the step is in the address, so Back goes one step
// back, and a description that could not be read is not said to lack what it says.
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { panelProps } from '../panels/panelProps.testkit';
import { EntitlementsProvider } from '@/components/licensing/EntitlementsContext';
import NewAssignment from './NewAssignment';

const ADDRESS = window.location.href;
afterEach(() => { vi.unstubAllGlobals(); window.history.replaceState(null, '', ADDRESS); sessionStorage.clear(); });

const READ = { composed: true, title: 'Weekly summary', prompt: 'Summarise the week.', repeatInterval: 'weekly', daysOfWeek: ['mon'], timeOfDay: '09:00' };
const UNREAD = { composed: false, title: null, prompt: null, repeatInterval: null, daysOfWeek: null, timeOfDay: null };

async function describeIt(specs: unknown[], target = 'assignment-review') {
    window.history.replaceState(null, '', '/app/cowork/new');
    const calls = stubRecordingFetch(({ url, method }) => {
        if (url.endsWith('/my-entitlements')) return jsonResponse({ tier: 'full', effective: { core: [] } });
        if (url.endsWith('/compose')) return jsonResponse(specs.length > 1 ? specs.shift() : specs[0]);
        if (url.endsWith('/api/cowork') && method === 'POST') return jsonResponse({ id: 'a1' });
        return jsonResponse({});
    });
    renderWithClient(<EntitlementsProvider><NewAssignment {...panelProps({ kind: 'new' })} /></EntitlementsProvider>);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('What should Bee do for you?'), 'Every Friday at 15:00 write three lines and send them to me');
    await user.click(screen.getByTestId('assignment-describe-next'));
    if (target === 'assignment-describe') await screen.findByText(/cannot use a mailbox/);
    else await screen.findByTestId(target);
    return Object.assign(user, { calls });
}

it('keeps the original request editable when there is no usable mailbox', async () => {
    const { calls } = await describeIt([{ ...READ, startsOn: 'new_mail' }], 'assignment-describe');
    expect(screen.getByLabelText('What should Bee do for you?')).toHaveValue('Every Friday at 15:00 write three lines and send them to me');
    expect(screen.queryByTestId('assignment-review')).toBeNull();
    expect(calls.some(call => call.method === 'POST' && call.url.endsWith('/api/cowork'))).toBe(false);
});

describe('the step in the address', () => {
    it('without a safe test, waits for an explicit start and creates exactly once, with no live trial', async () => {
        const user = await describeIt([READ]);
        const writes = () => user.calls.filter(call => call.method === 'POST' && !call.url.endsWith('/compose'));
        await user.click(screen.getByTestId('assignment-review-next'));
        expect(await screen.findByText(/There is no test run/)).toBeVisible();
        expect(screen.queryByTestId('assignment-test-start')).toBeNull();
        expect(writes()).toHaveLength(0);
        await user.click(screen.getByRole('button', { name: 'Back' }));
        expect(writes()).toHaveLength(0);
        await user.click(await screen.findByTestId('assignment-review-next'));
        await user.click(await screen.findByRole('button', { name: 'Turn on' }));
        await waitFor(() => expect(writes()).toHaveLength(1));
        expect(writes()[0].body).toMatchObject({ setup: { steps: false }, timeOfDay: '09:00' });
        expect(writes()[0].body).not.toHaveProperty('startNow');
    });

    it('Back goes one step back, and Forward there again', async () => {
        const user = await describeIt([READ]);
        await waitFor(() => expect(window.location.search).toBe('?step=review'));
        await user.click(screen.getByTestId('assignment-review-next'));
        await waitFor(() => expect(window.location.search).toBe('?step=test'));
        act(() => { window.history.back(); });
        expect(await screen.findByTestId('assignment-review')).toBeVisible();
        act(() => { window.history.back(); });
        expect(await screen.findByTestId('assignment-describe')).toBeVisible();
        expect(window.location.search).toBe('');
        act(() => { window.history.forward(); });
        expect(await screen.findByTestId('assignment-review')).toBeVisible();
    });

    it('the wizard’s own Back takes the entry back as well', async () => {
        const user = await describeIt([READ]);
        await waitFor(() => expect(window.location.search).toBe('?step=review'));
        await user.click(screen.getByRole('button', { name: 'Back' }));
        expect(await screen.findByTestId('assignment-describe')).toBeVisible();
        await waitFor(() => expect(window.location.search).toBe(''));
    });

    it('a reload on a later step starts at the description, in the address too', async () => {
        window.history.replaceState(null, '', '/app/cowork/new?step=review');
        stubRecordingFetch(() => jsonResponse({}));
        renderWithClient(<EntitlementsProvider><NewAssignment {...panelProps({ kind: 'new' })} /></EntitlementsProvider>);
        expect(await screen.findByTestId('assignment-describe')).toBeVisible();
        await waitFor(() => expect(window.location.search).toBe(''));
    });
});

describe('a description Bee could not read', () => {
    it('is said as that: neither the time nor who gets it is said to be missing, and both can be chosen', async () => {
        const user = await describeIt([UNREAD]);
        expect(screen.getByTestId('assignment-review-unread')).toHaveTextContent('Bee could not read your description just now.');
        expect(screen.getByRole('heading', { name: 'Fill in the rest yourself' })).toBeVisible();
        expect(screen.getByText('Bee could not read when. Choose it here.')).toBeVisible();
        expect(screen.queryByText(/does not say when|Nothing leaves Bee Flow|This is what Bee will do/)).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Send it to me' }));
        expect(await screen.findByTestId('assignment-review-sends')).toHaveTextContent('Sends the result to You');
    });

    it('can be read again from there', async () => {
        const user = await describeIt([UNREAD, READ]);
        await user.click(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByRole('heading', { name: 'This is what Bee will do' })).toBeVisible();
        expect(screen.getByTestId('assignment-review-name')).toHaveValue('Weekly summary');
    });
});
