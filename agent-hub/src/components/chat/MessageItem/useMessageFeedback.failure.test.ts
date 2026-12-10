import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { useMessageFeedback, type FeedbackContext } from './useMessageActions';

/**
 * A rating or comment that did not arrive is not shown as sent: the form stays open with the text in it and says so,
 * and "Thanks" only follows a rating the server took.
 */

let fetchSpy: MockInstance<typeof fetch>;
let ok = true;
beforeEach(() => {
    ok = true;
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => (ok
        ? new Response('{}', { status: 200 })
        : new Response(JSON.stringify({ error: 'down' }), { status: 503 })));
});
afterEach(() => { fetchSpy.mockRestore(); });

const context: FeedbackContext = {
    msg: { id: 'm2', role: 'assistant', content: 'Answer' },
    idx: 1,
    chatSource: 'direct',
    allMessages: [],
};

describe('useMessageFeedback when the server does not take it', () => {
    it('keeps the form open with the comment and says it was not sent', async () => {
        const { result } = renderHook(() => useMessageFeedback(context));
        act(() => { result.current.handleThumbClick('down'); });
        await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
        ok = false;
        act(() => { result.current.setFeedbackComment('It gave the wrong year'); });
        await act(async () => { await result.current.handleFeedbackSubmit(); });
        expect(result.current.showFeedbackForm).toBe(true);
        expect(result.current.feedbackComment).toBe('It gave the wrong year');
        expect(result.current.feedbackSubmitted).toBe(false);
        expect(result.current.submitError).toBe(true);
    });

    it('a rating that fails is not thanked', async () => {
        ok = false;
        const { result } = renderHook(() => useMessageFeedback(context));
        await act(async () => { await result.current.handleThumbClick('up'); });
        expect(result.current.submitError).toBe(true);
        expect(result.current.feedbackSubmitted).toBe(false);
    });

    it('a comment the server took closes the form and thanks the member', async () => {
        const { result } = renderHook(() => useMessageFeedback(context));
        await act(async () => { await result.current.handleThumbClick('down'); });
        act(() => { result.current.setFeedbackComment('Fine now'); });
        await act(async () => { await result.current.handleFeedbackSubmit(); });
        expect(result.current.showFeedbackForm).toBe(false);
        expect(result.current.feedbackSubmitted).toBe(true);
        expect(result.current.submitError).toBe(false);
    });

    it('saves the comment after the initial rating even when clicked immediately', async () => {
        let acceptRating: (value: Response) => void = () => {};
        fetchSpy.mockImplementationOnce(() => new Promise(resolve => { acceptRating = resolve; }));
        const { result } = renderHook(() => useMessageFeedback(context));
        act(() => { void result.current.handleThumbClick('down'); });
        act(() => { result.current.setFeedbackComment('Needs a source'); });
        act(() => { void result.current.handleFeedbackSubmit(); });
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        acceptRating(new Response('{}'));
        await waitFor(() => expect(result.current.feedbackSubmitted).toBe(true));
        expect(fetchSpy).toHaveBeenCalledTimes(2);
        expect(fetchSpy.mock.calls[1][1]?.body).toContain('Needs a source');
    });
});
