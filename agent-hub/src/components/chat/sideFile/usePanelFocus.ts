// Where the keyboard focus goes around the file panel:
//   - a person opens the panel (a card's or a chip's Open): into it, on its heading (the file's name). A panel that
//     opened by itself because a new version arrived leaves the focus where the person is typing;
//   - Alt+P (panelShortcut.ts): from the panel to the chat's message box, and from anywhere else into the panel;
//   - the panel closes (×, or "Back to the chat" when it lies over the chat): back to what opened it, or the message
//     box when that is gone.
import { useEffect, useRef } from 'react';
import type { SideFileState } from '@/AgentHub/useSideFileState';
import { isPanelShortcut } from './panelShortcut';
import { focusComposer } from './sideFileEvents';
import { usePanelLayout } from './panelLayout';

const PANEL = '[data-testid="side-file-panel"]';

/** The chat's message box: the composer takes the focus itself; on the chat's home it is found on the page. */
function focusChat(): void {
    focusComposer();
    requestAnimationFrame(() => {
        const active = document.activeElement;
        if (active && active !== document.body && !active.closest(PANEL)) return;
        document.querySelector<HTMLTextAreaElement>('[data-testid="chat-input-form"] textarea')?.focus();
    });
}

export default function usePanelFocus(state: SideFileState) {
    const headingRef = useRef<HTMLHeadingElement>(null);
    const { layer } = usePanelLayout();
    const { file, claimFocus } = state;

    useEffect(() => {
        if (file && claimFocus()) headingRef.current?.focus();
    }, [file, claimFocus]);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (!isPanelShortcut(e)) return;
            e.preventDefault();
            const heading = headingRef.current;
            if (heading?.closest(PANEL)?.contains(document.activeElement)) focusChat();
            else heading?.focus();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    const leave = (how: () => void) => {
        const opener = state.opener();
        how();
        window.setTimeout(() => {
            if (opener?.isConnected) opener.focus();
            else focusChat();
        }, 0);
    };
    return {
        headingRef,
        close: () => leave(state.close),
        /** "Back to the chat" while the panel lies over it: the panel goes, the selection stays. */
        back: layer ? () => leave(state.dismiss) : null,
    };
}
