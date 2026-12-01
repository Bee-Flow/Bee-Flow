// The Cowork home's Bee input (./CoworkBeeInput.tsx) keeps the member's sentence in sight: "You asked: …" with a
// line saying Bee is working on it while it does, and after a failure the sentence is still there to retry or edit.
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import CoworkHome from './CoworkHome';

afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear(); });

const SENTENCE = 'Summarise every client mail and put a task in Planner';

function serve(intent: () => Response) {
    return stubRecordingFetch(({ url }) => {
        const path = new URL(url, 'http://x').pathname;
        if (path === '/api/cowork') return jsonResponse({ schedules: [], maxSchedules: 10 });
        if (path === '/api/cowork/home/intent') return intent();
        return jsonResponse({});
    });
}

describe('the sentence the member sent', () => {
    it('shows "You asked" and that Bee is working on it while it does', async () => {
        // The answer's body arrives only when the test says so: until then Bee is busy.
        let release: () => void = () => {};
        const body = new ReadableStream<Uint8Array>({ start(controller) {
            release = () => { controller.enqueue(new TextEncoder().encode(JSON.stringify({ error: 'The AI is not available right now.' }))); controller.close(); };
        } });
        serve(() => new Response(body, { status: 503, headers: { 'Content-Type': 'application/json' } }));
        renderWithClient(<CoworkHome guided onOpenTask={vi.fn()} onOpenPanel={vi.fn()} />);
        const user = userEvent.setup();
        await user.type(screen.getByRole('textbox', { name: 'Ask Bee…' }), `${SENTENCE}{Enter}`);
        expect(await screen.findByTestId('cowork-you-asked')).toHaveTextContent(`You asked: ${SENTENCE}`);
        expect(screen.getByText('Bee is reading your request. This takes a few seconds…')).toBeInTheDocument();
        release();
        await waitFor(() => expect(screen.queryByText('Bee is reading your request. This takes a few seconds…')).toBeNull());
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
        // Once it is in the box it stands there only.
        expect(screen.queryByTestId('cowork-you-asked')).toBeNull();
    });

    it('Stop while Bee reads gives the sentence back', async () => {
        vi.stubGlobal('fetch', vi.fn((url: unknown, init?: RequestInit) => (String(url).endsWith('/home/intent')
            ? new Promise<Response>((_resolve, reject) => { init?.signal?.addEventListener('abort', () => reject(new DOMException('stopped', 'AbortError'))); })
            : Promise.resolve(jsonResponse(String(url).endsWith('/api/cowork') ? { schedules: [], maxSchedules: 10 } : {})))));
        renderWithClient(<CoworkHome guided onOpenTask={vi.fn()} onOpenPanel={vi.fn()} />);
        const user = userEvent.setup();
        const box = screen.getByRole('textbox', { name: 'Ask Bee…' });
        await user.type(box, `${SENTENCE}{Enter}`);
        await user.click(await screen.findByRole('button', { name: 'Stop' }));
        await waitFor(() => expect(box).toHaveValue(SENTENCE));
        expect(box).toHaveFocus();
        expect(screen.queryByText(/Bee is reading your request/)).toBeNull();
    });

    it('at the limit the refusal leaves the sentence in the box', async () => {
        stubRecordingFetch(({ url }) => {
            const path = new URL(url, 'http://x').pathname;
            if (path === '/api/cowork') return jsonResponse({ schedules: [{ id: 'a', title: 'Other work', prompt: 'p', runCount: 0 }], maxSchedules: 1 });
            return jsonResponse(path === '/api/cowork/home/intent' ? { action: 'create' } : {});
        });
        renderWithClient(<CoworkHome guided onOpenTask={vi.fn()} onOpenPanel={vi.fn()} />);
        const user = userEvent.setup();
        await screen.findByTestId('cowork-at-limit');
        const box = screen.getByRole('textbox', { name: 'Ask Bee…' });
        await user.type(box, `${SENTENCE}{Enter}`);
        expect(await screen.findByRole('status')).toHaveTextContent('You have 1 assignments, the most you can have.');
        expect(box).toHaveValue(SENTENCE);
    });

    it('an answer that opens a page waits while the member is on another one, and goes on when asked', async () => {
        let release: () => void = () => {};
        const body = new ReadableStream<Uint8Array>({ start(controller) {
            release = () => { controller.enqueue(new TextEncoder().encode(JSON.stringify({ action: 'preferences' }))); controller.close(); };
        } });
        serve(() => new Response(body, { headers: { 'Content-Type': 'application/json' } }));
        const onOpenPanel = vi.fn();
        const home = (hidden: boolean) => <div hidden={hidden}><CoworkHome guided onOpenTask={vi.fn()} onOpenPanel={onOpenPanel} /></div>;
        const view = renderWithClient(home(false));
        const user = userEvent.setup();
        await user.type(screen.getByRole('textbox', { name: 'Ask Bee…' }), 'Change how often you mail me{Enter}');
        view.rerender(home(true));
        release();
        await screen.findByTestId('cowork-held-answer');
        expect(onOpenPanel).not.toHaveBeenCalled();
        view.rerender(home(false));
        await user.click(screen.getByRole('button', { name: 'Take me there' }));
        expect(onOpenPanel).toHaveBeenCalledWith({ kind: 'settings', section: undefined });
        expect(screen.queryByTestId('cowork-held-answer')).toBeNull();
    });

    it('what is typed, or still being read, is there again after the page was left', async () => {
        serve(() => jsonResponse({ error: 'The AI is not available right now.' }, 503));
        const first = renderWithClient(<CoworkHome guided onOpenTask={vi.fn()} onOpenPanel={vi.fn()} />);
        const user = userEvent.setup();
        await user.type(screen.getByRole('textbox', { name: 'Ask Bee…' }), `${SENTENCE}{Enter}`);
        await screen.findByRole('button', { name: 'Try again' });
        first.unmount();
        const second = renderWithClient(<CoworkHome guided onOpenTask={vi.fn()} onOpenPanel={vi.fn()} />);
        const box = screen.getByRole('textbox', { name: 'Ask Bee…' });
        expect(box).toHaveValue(SENTENCE);
        await user.clear(box);
        await user.type(box, 'Half a sent');
        second.unmount();
        renderWithClient(<CoworkHome guided onOpenTask={vi.fn()} onOpenPanel={vi.fn()} />);
        expect(screen.getByRole('textbox', { name: 'Ask Bee…' })).toHaveValue('Half a sent');
    });
});
