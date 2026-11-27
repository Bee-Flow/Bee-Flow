// The Cowork home's Bee input (./CoworkBeeInput.tsx) keeps the member's sentence in sight: "You asked: …" with a
// line saying Bee is working on it while it does, and after a failure the sentence is still there to retry or edit.
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import CoworkHome from './CoworkHome';

afterEach(() => { vi.unstubAllGlobals(); });

const SENTENCE = 'Summarise every client mail and put a task in Planner';

function serve(intent: () => Response | Promise<Response>) {
    return stubRecordingFetch(({ url }) => {
        const path = new URL(url, 'http://x').pathname;
        if (path === '/api/cowork') return jsonResponse({ schedules: [], maxSchedules: 10 });
        if (path === '/api/cowork/home/intent') return intent();
        return jsonResponse({});
    });
}

describe('the sentence the member sent', () => {
    it('shows "You asked" and that Bee is working on it while it does', async () => {
        let release: (r: Response) => void = () => {};
        serve(() => new Promise<Response>((resolve) => { release = resolve; }));
        renderWithClient(<CoworkHome guided onOpenTask={vi.fn()} onOpenPanel={vi.fn()} />);
        const user = userEvent.setup();
        await user.type(screen.getByRole('textbox', { name: 'Ask Bee…' }), `${SENTENCE}{Enter}`);
        expect(await screen.findByTestId('cowork-you-asked')).toHaveTextContent(`You asked: ${SENTENCE}`);
        expect(screen.getByText('Bee is reading your request…')).toBeInTheDocument();
        release(jsonResponse({ error: 'The AI is not available right now.' }, 503));
        await waitFor(() => expect(screen.queryByText('Bee is reading your request…')).toBeNull());
    });

    it('keeps the sentence after a failure, and Edit puts it back in the box', async () => {
        serve(() => jsonResponse({ error: 'The AI is not available right now.' }, 503));
        renderWithClient(<CoworkHome guided onOpenTask={vi.fn()} onOpenPanel={vi.fn()} />);
        const user = userEvent.setup();
        const box = screen.getByRole('textbox', { name: 'Ask Bee…' });
        await user.type(box, `${SENTENCE}{Enter}`);
        expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
        expect(screen.getByTestId('cowork-you-asked')).toHaveTextContent(SENTENCE);
        await user.click(screen.getByRole('button', { name: 'Edit' }));
        expect(box).toHaveValue(SENTENCE);
    });
});
