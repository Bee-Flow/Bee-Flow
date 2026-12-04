// The AI's open suggestions marked in the page while their panel is closed:
// a page opened again with suggestions waiting shows where they are at once,
// and a click on a marked passage opens its suggestion (PageEditor). While the
// panel is open it paints them itself (with the focused one stronger).

import { useEffect, useRef } from 'react';
import type { Suggestion } from '@/api/queries/suggestions';
import type { NotebookEditorHandle } from '../notebook/detail/editorHandle';
import { logger } from '@/utils/logger';

export default function usePendingSuggestionMarks(
    editorRef: React.RefObject<NotebookEditorHandle | null>,
    suggestions: Suggestion[] | undefined,
    panelOpen: boolean,
) {
    const list = (suggestions || []).filter((s) => s.status === 'open' && s.anchor?.quote).map((s) => ({ id: s.id, anchor: s.anchor }));
    const key = list.map((s) => `${s.id}:${s.anchor.quote}`).join('\u0000');
    const latest = useRef(list);
    useEffect(() => { latest.current = list; });
    useEffect(() => {
        if (panelOpen) return;
        try { editorRef.current?.highlightSuggestions?.(latest.current, null); } catch (err) { logger.debug('marking is a courtesy', err); }
    }, [editorRef, key, panelOpen]);
}
