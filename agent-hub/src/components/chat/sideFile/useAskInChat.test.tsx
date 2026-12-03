import type { ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PanelLayoutContext, type PanelLayout } from './panelLayout';
import { COMPOSER_FOCUS_EVENT } from './sideFileEvents';
import useAskInChat from './useAskInChat';

/** "Ask about this" puts the cursor in the message box; a panel that hides that box goes back to the chat first. */
function asked(layout: PanelLayout, fullScreen = false) {
    const dismiss = vi.fn();
    const focused = vi.fn();
    window.addEventListener(COMPOSER_FOCUS_EVENT, focused);
    const wrapper = ({ children }: { children: ReactNode }) => <PanelLayoutContext.Provider value={layout}>{children}</PanelLayoutContext.Provider>;
    const { result } = renderHook(() => useAskInChat({ dismiss }, fullScreen), { wrapper });
    result.current('x');
    window.removeEventListener(COMPOSER_FOCUS_EVENT, focused);
    return { dismiss, typed: (focused.mock.calls[0]?.[0] as CustomEvent<{ typed: string }> | undefined)?.detail.typed };
}

describe('useAskInChat', () => {
    it('beside the chat, or over it with the box below: the panel stays and the box takes the cursor', () => {
        expect(asked({ layer: false })).toEqual({ dismiss: expect.any(Function), typed: 'x' });
        expect(asked({ layer: false }).dismiss).not.toHaveBeenCalled();
        expect(asked({ layer: true }).dismiss).not.toHaveBeenCalled();
    });

    it('over the chat home (the box under the panel) or full screen: back to the chat, then the box', () => {
        const over = asked({ layer: true, coversComposer: true });
        expect(over.dismiss).toHaveBeenCalled();
        expect(over.typed).toBe('x');
        expect(asked({ layer: false }, true).dismiss).toHaveBeenCalled();
    });
});
