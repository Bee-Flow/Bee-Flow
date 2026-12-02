// "Set it up yourself" (./NewAssignment.tsx) against a recording fetch: the step is in the address, so Back goes one step
// back, and a description that could not be read is not said to lack what it says.
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { panelProps } from '../panels/panelProps.testkit';
import NewAssignment from './NewAssignment';

const ADDRESS = window.location.href;
afterEach(() => { vi.unstubAllGlobals(); window.history.replaceState(null, '', ADDRESS); sessionStorage.clear(); });

const READ = { composed: true, title: 'Weekly summary', prompt: 'Summarise the week.', repeatInterval: 'weekly', daysOfWeek: ['mon'], timeOfDay: '09:00' };
const UNREAD = { composed: false, title: null, prompt: null, repeatInterval: null, daysOfWeek: null, timeOfDay: null };

async function describeIt(specs: unknown[]) {
    window.history.replaceState(null, '', '/app/cowork/new');
    stubRecordingFetch(({ url }) => jsonResponse(url.endsWith('/compose') ? (specs.length > 1 ? specs.shift() : specs[0]) : {}));
    renderWithClient(<NewAssignment {...panelProps({ kind: 'new' })} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('What should Bee do for you?'), 'Every Friday at 15:00 write three lines and send them to me');
    await user.click(screen.getByTestId('assignment-describe-next'));
    await screen.findByTestId('assignment-review');
    return user;
}

describe('the step in the address', () => {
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
        renderWithClient(<NewAssignment {...panelProps({ kind: 'new' })} />);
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
