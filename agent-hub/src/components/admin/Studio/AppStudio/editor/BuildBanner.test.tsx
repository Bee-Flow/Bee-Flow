import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { EditorChromeContext } from './EditorChromeContext';
import BuildBanner from './BuildBanner';
import { BuildCueContext } from './BuildCueContext';
import type { ComponentProps } from 'react';
import { stub } from '@/test/mocks';

// The English fallbacks render (no translation provider mounted), which is
// what the rest of the AppStudio suite asserts on.
function mount(cue: ComponentProps<typeof BuildCueContext.Provider>['value'], props = {}) {
    return render(
        <BuildCueContext.Provider value={cue}>
            <BuildBanner {...props} />
        </BuildCueContext.Provider>,
    );
}

const liveCue = (extra = {}) => ({
    running: true,
    startedAt: Date.now() - 42_000,
    phase: 'building',
    lastCall: { name: 'app_add_components', title: 'Added 12 components', detail: null, added: [], ok: true },
    todos: [],
    phaseInfo: null,
    engine: null,
    turn: null,
    toolDraft: null,
    reveal: null,
    finalized: false,
    stopped: false,
    skipped: null,
    componentCount: 12,
    screenCount: 2,
    ...extra,
});

describe('BuildBanner — the chapter', () => {
    it('names the screen being built after the verb, live only', () => {
        mount(stub<Parameters<typeof mount>[0]>(liveCue()), { screen: { id: 'scr_b', name: 'Suppliers', reason: 'typing' } });
        expect(screen.getByTestId('app-build-verb').textContent).toContain('Added 12 components');
        expect(screen.getByTestId('app-build-screen').textContent).toBe(' · on Suppliers');
    });

    it('says nothing twice: a verb that already names the screen gets no "on …"', () => {
        mount(stub<Parameters<typeof mount>[0]>(liveCue({ lastCall: { name: 'app_add_screen', title: 'Added a screen', detail: 'Suppliers', added: [{ id: 'scr_b', type: 'screen' }], ok: true } })), { screen: { id: 'scr_b', name: 'Suppliers', reason: 'screen' } });
        expect(screen.getByTestId('app-build-verb').textContent).toContain('Suppliers');
        expect(screen.queryByTestId('app-build-screen')).toBeNull();
    });

    it('no screen resolved, or a build that ended → no chapter line', () => {
        mount(stub<Parameters<typeof mount>[0]>(liveCue()), { screen: null });
        expect(screen.queryByTestId('app-build-screen')).toBeNull();
    });

    it('shows only measured progress, leaves the timer out of speech and keeps Follow keyboard accessible', async () => {
        const user = userEvent.setup();
        const onFollow = vi.fn();
        const cue = liveCue({
            lastCall: { name: 'app_code_edit', title: 'Edited src/Private.jsx', detail: 'const secret = 42' },
            todos: [{ text: 'Write src/Private.jsx', done: true }, { text: 'Check the view', done: false }],
            engine: { modelId: 'private-model', providerType: 'provider', local: true, readTokPerSec: 123 },
        });
        const view = mount(stub<Parameters<typeof mount>[0]>(cue), { following: false, onFollow, screen: { name: 'src/Hidden.tsx' } });
        const status = screen.getByRole('status');
        expect(status).toHaveTextContent('Adjusting how the app works…');
        expect(status).toHaveTextContent('1 of 2 done');
        expect(status).not.toContainElement(screen.getByRole('timer'));
        expect(screen.getByRole('timer')).toHaveAttribute('aria-live', 'off');
        expect(view.container.innerHTML).not.toMatch(/\.jsx|\.tsx|provider|model|secret/);
        expect(screen.queryByTestId('app-build-engine')).toBeNull();
        await user.tab();
        expect(screen.getByRole('button', { name: 'Follow the build' })).toHaveFocus();
        await user.keyboard('{Enter}');
        expect(onFollow).toHaveBeenCalledOnce();
    });

    it.each([
        [{ saved: false }, 'Request complete'],
        [{ saved: true }, 'Draft saved'],
        [{ saved: false, awaitingInput: true }, 'The assistant needs your input.'],
        [{ saved: true, needsAttention: true }, 'Some changes need your attention.'],
        [{ saved: false, failed: true }, 'The assistant couldn’t finish this request.'],
        [{ saved: true, failed: true }, 'The assistant couldn’t finish. Your latest draft is saved.'],
    ] as const)('reports only the confirmed result %j and retires it', (changes, sentence) => {
        vi.useFakeTimers();
        try {
            const outcome = { at: Date.now(), needsAttention: false, awaitingInput: false, failed: false, ...changes };
            mount(stub<Parameters<typeof mount>[0]>(liveCue({ running: false, finalized: true, outcome })));
            expect(screen.getByRole('status')).toHaveTextContent(sentence);
            expect(screen.getByRole('status')).not.toHaveTextContent(/12 components|2 screens/);
            act(() => { vi.advanceTimersByTime(8100); });
            expect(screen.queryByTestId('app-build-banner')).toBeNull();
        } finally {
            vi.useRealTimers();
        }
    });

    it('keeps the way back to the assistant available while focused, even after the timeout', async () => {
        vi.useFakeTimers();
        try {
            const focusAiChat = vi.fn();
            const outcome = { at: Date.now(), saved: false, awaitingInput: true };
            render(
                <EditorChromeContext.Provider value={{ focusAiChat }}>
                    <BuildCueContext.Provider value={stub<Parameters<typeof mount>[0]>(liveCue({ running: false, outcome }))}>
                        <BuildBanner />
                    </BuildCueContext.Provider>
                </EditorChromeContext.Provider>,
            );
            const open = screen.getByRole('button', { name: 'Open assistant' });
            act(() => open.focus());
            act(() => { vi.advanceTimersByTime(8100); });
            expect(open).toHaveFocus();
            vi.useRealTimers();
            const user = userEvent.setup();
            await user.keyboard('{Enter}');
            expect(focusAiChat).toHaveBeenCalledOnce();
            await user.tab();
            expect(screen.queryByTestId('app-build-banner')).toBeNull();
        } finally {
            vi.useRealTimers();
        }
    });

    it('the farewell has no chapter line either', () => {
        const ended = { ...liveCue(), running: false, finalized: true, startedAt: Date.now() - 60_000 };
        // A banner that saw the live cue and then its end shows the farewell.
        const { rerender } = render(
            <BuildCueContext.Provider value={stub<ComponentProps<typeof BuildCueContext.Provider>['value']>(liveCue())}>
                <BuildBanner screen={{ id: 'scr_b', name: 'Suppliers' }} />
            </BuildCueContext.Provider>,
        );
        rerender(
            <BuildCueContext.Provider value={stub<ComponentProps<typeof BuildCueContext.Provider>['value']>(ended)}>
                <BuildBanner screen={{ id: 'scr_b', name: 'Suppliers' }} />
            </BuildCueContext.Provider>,
        );
        expect(screen.getByTestId('app-build-farewell')).toBeTruthy();
        expect(screen.queryByTestId('app-build-screen')).toBeNull();
    });
});

it('shows one progress indicator while the chat is visible and keeps follow available when browsing away', async () => {
    const onFollow = vi.fn();
    const show = (assistantVisible: boolean, following: boolean) => (
        <EditorChromeContext.Provider value={{ assistantVisible }}>
            <BuildCueContext.Provider value={stub<Parameters<typeof mount>[0]>(liveCue())}>
                <BuildBanner following={following} onFollow={onFollow} />
            </BuildCueContext.Provider>
        </EditorChromeContext.Provider>
    );
    const view = render(show(true, true));
    expect(screen.queryByTestId('app-build-banner')).toBeNull();
    view.rerender(show(false, true));
    expect(screen.getByTestId('app-build-banner')).toBeVisible();
    view.rerender(show(true, false));
    await userEvent.click(screen.getByTestId('app-build-follow'));
    expect(onFollow).toHaveBeenCalledOnce();
});
