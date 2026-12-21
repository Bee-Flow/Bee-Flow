import { useCallback, useMemo, useRef, useState } from 'react';
import scopedStorage from '@/utils/scopedStorage';
import type { DraftContext, EditorChrome } from '../../chat/builderPaneModel';
import type { BuildCueValue } from '../BuildCueContext';
import { CHAT } from './ShellPanes';
import type { SidePane } from './ShellPanes';

/** Commands implemented by the mounted header, without a stale handler after unmount. */
function useHeaderCommand() {
    const current = useRef<(() => void) | null>(null);
    const register = useCallback((open: () => void) => {
        current.current = open;
        return () => { if (current.current === open) current.current = null; };
    }, []);
    const run = useCallback(() => current.current?.(), []);
    return [run, register] as const;
}

/** The live build, published by the chat pane and read by the canvas. */
export type BuildCue = BuildCueValue;

interface ChromeInputs {
    chatPane: SidePane;
    floating?: boolean;
    hasAssistant?: boolean;
    commitTurn: EditorChrome['commitTurn'];
    markSaved: EditorChrome['markSaved'];
    flush: EditorChrome['flush'];
    adoptServerDefinition: EditorChrome['adoptServerDefinition'];
    appId: string | null;
    undo: () => void;
}

/**
 * The shell's editing handles for the AI chat pane (EditorChromeContext), and
 * the build cue the pane publishes for the canvas.
 *
 * appId is exposed so the inspector's BI "Configure data" builder can reach
 * the data API without threading a prop through every panel. undoTurn = the
 * shell's single history.undo — the chat pane's "Undo change" affordance reuses
 * it (an AI turn is committed as ONE history entry, so one undo reverts the
 * whole turn). The live build is state here because the pane and the canvas
 * are siblings under the shell (see BuildCueContext.js).
 */
export function useChromeHandles({ chatPane, floating, hasAssistant, commitTurn, markSaved, flush, adoptServerDefinition, appId, undo }: ChromeInputs) {
    const { setOpen: setChatOpen } = chatPane;
    const assistantVisible = !!hasAssistant && chatPane.open;
    // Reach the AI composer from anywhere (⌘K's "Ask the AI builder"): open
    // the chat pane FIRST — focus() inside a display:none subtree is a no-op,
    // and the collapsed state is persisted, so without this the command was
    // permanently dead for anyone who had ever collapsed the pane. The focus
    // itself waits a frame so it runs after the un-hide has committed.
    const focusAiChat = useCallback(() => {
        setChatOpen((open) => {
            if (!open) scopedStorage.setItem(CHAT.openKey, '1');
            return true;
        });
        requestAnimationFrame(() => {
            if (typeof document === 'undefined') return;
            const el = document.querySelector<HTMLElement>('[data-app-ai-composer]');
            if (el && typeof el.focus === 'function') el.focus();
        });
    }, [setChatOpen]);

    // "Change with AI": a draft for the composer. It never sends; the composer applies it when `n` changes.
    const [aiDraft, setAiDraft] = useState<{ text: string; n: number; context?: DraftContext } | null>(null);
    const askAi = useCallback((text: string, context?: DraftContext) => {
        setAiDraft((prev) => ({ text, n: (prev?.n ?? 0) + 1, context }));
        focusAiChat();
    }, [focusAiChat]);

    // Keep fine-grained focus in refs. Only switching Data tabs updates the assistant's suggestions.
    const [dataTab, setDataTab] = useState<string | null>(null);
    const dataFocusRef = useRef<DraftContext | null>(null);
    const reportDataFocus = useCallback((focus: DraftContext | null) => { dataFocusRef.current = focus; }, []);
    const dataFocus = useCallback(() => dataFocusRef.current, []);
    const dataAreaRef = useRef<string | null>(null);
    const reportDataArea = useCallback((tab: string | null, visibleTab?: string) => {
        dataAreaRef.current = tab;
        setDataTab(visibleTab ?? tab);
    }, []);
    const dataArea = useCallback(() => dataAreaRef.current, []);

    const [buildCue, setBuildCue] = useState<BuildCue | null>(null);
    const [showTests, registerOpenTests] = useHeaderCommand();
    const [showPreview, registerOpenPreview] = useHeaderCommand();
    const navigate = useCallback((show: () => void) => {
        if (floating) setChatOpen(false);
        show();
    }, [floating, setChatOpen]);
    const openTests = useCallback(() => navigate(showTests), [navigate, showTests]);
    const openPreview = useCallback(() => navigate(showPreview), [navigate, showPreview]);
    const [openVersions, registerOpenVersions] = useHeaderCommand();
    const chrome = useMemo(
        () => ({ hasAssistant, assistantVisible, commitTurn, markSaved, flush, adoptServerDefinition, appId, undoTurn: undo, focusAiChat, askAi, aiDraft, publishBuildCue: setBuildCue, reportDataArea, dataArea, dataTab, reportDataFocus, dataFocus, openTests, registerOpenTests, openPreview, registerOpenPreview, openVersions, registerOpenVersions }),
        [hasAssistant, assistantVisible, commitTurn, markSaved, flush, adoptServerDefinition, appId, undo, focusAiChat, askAi, aiDraft, reportDataArea, dataArea, dataTab, reportDataFocus, dataFocus, openTests, registerOpenTests, openPreview, registerOpenPreview, openVersions, registerOpenVersions],
    );
    return { chrome, buildCue };
}
