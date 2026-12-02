import { useCallback, useState } from 'react';
import { readDraft, writeDraft } from './drafts';
import { useUnsentGuard } from './useUnsentGuard';

/**
 * A text field whose words outlive it: closing the drawer, opening another item or switching tabs keeps them under
 * `key` (memory only, see drafts.ts), and a reload asks first. Without a key it is a plain field.
 */
export function useTextDraft(key: string | undefined, initial = ''): [string, (next: string) => void] {
    const [text, setText] = useState(() => readDraft(key)?.text ?? initial);
    const change = useCallback((next: string) => {
        setText(next);
        writeDraft(key, { text: next, picked: [] });
    }, [key]);
    useUnsentGuard(!!key && !!text.trim());
    return [text, change];
}
