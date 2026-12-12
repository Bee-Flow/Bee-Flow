import { useEffect } from 'react';
import { useEditorChrome } from '../editor/EditorChromeContext';
import type { DraftContext } from '../chat/builderPaneModel';

/** Point a typed question at published metadata. Never pass an unsaved recipe or sample row. */
export function useDataFocus({ kind, tableId, stepIndex, stepKind, sourceId }: DraftContext) {
    const report = useEditorChrome()?.reportDataFocus;
    useEffect(() => {
        if (!report) return;
        report(sourceId ? { kind, sourceId } : { kind, tableId, stepIndex, stepKind });
        return () => report(null);
    }, [report, kind, tableId, stepIndex, stepKind, sourceId]);
}
