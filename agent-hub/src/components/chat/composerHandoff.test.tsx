import { renderHook } from '@testing-library/react';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { askBeeWithFiles, openChatWithPrompt, takeComposerHandoff, takeImageWanted, useComposerHandoff, useImageWanted } from './composerHandoff';

/**
 * Files handed to the composer of a new regular chat ("Ask Bee" on a filled-in template): the app goes to a new
 * direct chat, and the composer takes the files once, as soon as it may (a direct, non-incognito chat).
 */

const docx = () => new File(['PK'], 'letter_filled.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });

beforeEach(() => {
    takeComposerHandoff();
    window.history.replaceState(null, '', '/app/documents?tab=templates');
});

describe('handing files to a new chat', () => {
    it('opens the composer of a new direct chat, as Back and Forward would', () => {
        const popped = vi.fn();
        window.addEventListener('popstate', popped);
        askBeeWithFiles([docx()]);
        window.removeEventListener('popstate', popped);
        expect(window.location.pathname).toBe('/app');
        expect(window.history.state).toEqual({ hub: true, home: 'direct' });
        expect(popped).toHaveBeenCalledTimes(1);
    });

    it('the composer takes the files on mount, once', () => {
        askBeeWithFiles([docx()], 'Make the tone friendlier');
        const accept = vi.fn();
        renderHook(() => useComposerHandoff(true, accept));
        expect(accept).toHaveBeenCalledTimes(1);
        expect(accept.mock.calls[0][0][0].name).toBe('letter_filled.docx');
        expect(accept.mock.calls[0][1]).toBe('Make the tone friendlier');
        expect(takeComposerHandoff()).toBeNull();
    });

    it('a composer that may not take files (incognito, a team chat) leaves them, and takes them once it may', () => {
        const accept = vi.fn();
        const { rerender } = renderHook(({ on }) => useComposerHandoff(on, accept), { initialProps: { on: false } });
        act(() => askBeeWithFiles([docx()]));
        expect(accept).not.toHaveBeenCalled();
        rerender({ on: true });
        expect(accept).toHaveBeenCalledTimes(1);
    });

    it('a composer already on screen takes files handed later', () => {
        const accept = vi.fn();
        renderHook(() => useComposerHandoff(true, accept));
        act(() => askBeeWithFiles([docx()]));
        expect(accept).toHaveBeenCalledTimes(1);
    });
});

describe('a prompt typed into a new chat (a scenario\'s Try it)', () => {
    it('opens a new direct chat whose composer takes the text, without files and without sending it', () => {
        openChatWithPrompt('Summarise this thread into actions');
        expect(window.location.pathname).toBe('/app');
        expect(window.history.state).toEqual({ hub: true, home: 'direct' });
        const accept = vi.fn();
        renderHook(() => useComposerHandoff(true, accept));
        expect(accept).toHaveBeenCalledWith([], 'Summarise this thread into actions');
        expect(takeImageWanted()).toBe(false);
    });
});

describe('Image on for the chat a picture is opened in', () => {
    it('the handoff asks for Image on once, and a plain handoff does not', () => {
        askBeeWithFiles([docx()], '', { image: true });
        expect(takeImageWanted()).toBe(true);
        expect(takeImageWanted()).toBe(false);
        askBeeWithFiles([docx()]);
        expect(takeImageWanted()).toBe(false);
    });

    it('the chat turns Image on for itself when the handoff arrives', () => {
        const turnOn = vi.fn();
        renderHook(() => useImageWanted(turnOn));
        expect(turnOn).not.toHaveBeenCalled();
        act(() => askBeeWithFiles([docx()], '', { image: true }));
        expect(turnOn).toHaveBeenCalledTimes(1);
    });
});
