import { useEffect, useLayoutEffect, useRef } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { DraftContext } from './builderPaneModel';

/** A request "Change with AI" drafted; `n` counts the drafts, so the same text twice still lands. */
export interface ComposerDraft {
    text: string;
    n: number;
    context?: DraftContext;
}

/** The context a turn carries when the message still holds the drafted request (an edited-away draft points nowhere). */
export function draftContextFor(draft: ComposerDraft | null | undefined, sent: string): DraftContext | undefined {
    return draft?.context && sent.includes(draft.text.trim()) ? draft.context : undefined;
}

/**
 * Puts a drafted request in the composer: in an empty box as it is, in a box with text on a new line
 * after it, with the caret at the end so the person finishes the sentence. It never sends and never
 * replaces what was typed. Each draft is applied once, whatever re-renders follow.
 */
export default function useComposerDraft(
    draft: ComposerDraft | null | undefined,
    input: string,
    setInput: Dispatch<SetStateAction<string>>,
    composerRef: RefObject<HTMLTextAreaElement | null>,
): void {
    const applied = useRef(0);
    const inputRef = useRef(input);
    const caretAt = useRef<number | null>(null);
    useEffect(() => { inputRef.current = input; });
    const n = draft?.n ?? 0;
    const text = draft?.text ?? '';
    useEffect(() => {
        if (!n || n === applied.current) return;
        applied.current = n;
        const typed = inputRef.current;
        const next = typed.trim() ? `${typed.endsWith('\n') ? typed : `${typed}\n`}${text}` : text;
        caretAt.current = next.length;
        setInput(next);
    }, [n, text, setInput]);
    // After the new value is in the box: the caret goes to its end.
    useLayoutEffect(() => {
        const at = caretAt.current;
        const el = composerRef.current;
        if (at === null || !el || el.value.length !== at) return;
        caretAt.current = null;
        el.setSelectionRange(at, at);
        // The caret is at the end of a long request: show it.
        el.scrollTop = el.scrollHeight;
    }, [input, composerRef]);
}
