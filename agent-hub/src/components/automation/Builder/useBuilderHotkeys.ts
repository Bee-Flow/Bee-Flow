import { useEffect } from 'react';
import { keyboardOwnedElsewhere, inTextField } from './keyboardScope';

interface Props {
    enabled?: boolean;
    onUndo?: () => void;
    onRedo?: () => void;
    onSave?: () => void;
    onDryRun?: () => void;
    /** A run is starting or going: Cmd/Ctrl + Enter starts nothing (RUN-12). */
    runBlocked?: boolean;
    onEscape?: () => void;
    onAssistant?: () => void;
}

/**
 * Document-level keyboard shortcuts for the builder. Bound only while
 * the caller component is mounted so the shortcuts don't bleed into
 * other pages of the studio.
 *
 * Shortcuts:
 *   Cmd/Ctrl + Z          → onUndo
 *   Cmd/Ctrl + Shift + Z  → onRedo
 *   Cmd/Ctrl + Y          → onRedo (Windows convention; ignored if Shift)
 *   Cmd/Ctrl + S          → onSave (force-flush pending debounce)
 *   Cmd/Ctrl + Enter      → onDryRun (not while `runBlocked`)
 *   Escape                → onEscape (close the form overlay / inspector / panel)
 *
 * In a text field the browser owns undo/redo. The coalesced graph
 * history does not yet contain what was typed in the debounce window.
 *
 * `enabled` lets the parent pause the listener (e.g. when the builder
 * is hidden behind a different tab) without having to unmount this hook.
 */
export default function useBuilderHotkeys({
    enabled = true,
    onUndo,
    onRedo,
    onSave,
    onDryRun,
    runBlocked = false,
    onEscape,
    onAssistant,
}: Props) {
    useEffect(() => {
        if (!enabled) return undefined;

        const onKey = (e: KeyboardEvent) => {
            if (keyboardOwnedElsewhere(e)) return;
            if (e.key === 'Escape') {
                // The step editor restores keyboard focus on close itself.
                if (!document.querySelector('[data-testid=ndv-drawer]')) onEscape?.();
                return;
            }
            if (!e.metaKey && !e.ctrlKey) return;
            const key = e.key.toLowerCase();
            if (key === 'j' && onAssistant) { e.preventDefault(); onAssistant(); return; }
            if (key === 'z' || key === 'y') {
                if (inTextField(e)) return;
                const action = key === 'z' && !e.shiftKey ? onUndo : onRedo;
                if (action) { e.preventDefault(); action(); }
                return;
            }
            if (key === 's') {
                if (!onSave) return;
                e.preventDefault();
                onSave();
                return;
            }
            if (key === 'enter') {
                if (!onDryRun) return;
                // Cmd/Ctrl+Enter inside a text field universally means "submit
                // this field" (the AI chat composer, the flowlet composer,
                // etc.), NOT "dry-run the whole automation". Those composers
                // handle the key locally but don't stopPropagation, so firing
                // onDryRun here too launched an unintended dry-run alongside
                // the submit. Save remains available inside inputs.
                if (inTextField(e)) return;
                e.preventDefault();
                // One run at a time: a second press while one is going is
                // swallowed, not a second run.
                if (runBlocked) return;
                onDryRun();
            }
        };

        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [enabled, onUndo, onRedo, onSave, onDryRun, runBlocked, onEscape, onAssistant]);
}
