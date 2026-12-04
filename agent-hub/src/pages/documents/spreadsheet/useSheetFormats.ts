// Number formats set by hand from the sheet's tool row: the selected cells show
// as a number with decimals, with a thousands separator, a percentage, euros or
// a date (shared/expr/sheetFormat.mjs), or plainly again. The change shows at
// once, is saved into settings.sheet.formats[tab] on the latest version of the
// document (as the charts are, useSheetCharts), and is one step of the sheet's
// undo history. A save that fails puts the formats back and says so.

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { getDocument, updateDocument } from '../documentsApi';
import type { StudioDocument } from '../documentQueries';
import { withRangeFormat, type SheetFormat, type SheetFormatEntry } from '@/utils/sheetFormat';
import type { HistoryStep } from './useSheetHistory';

/** What the hook needs of the open sheet (useSheet). */
interface SheetFormatHost {
    readOnly: boolean;
    activeTab?: string;
    formats: SheetFormatEntry[];
    applyFormats: (formats: SheetFormatEntry[]) => void;
    pushStep: (step: HistoryStep) => void;
}

type SheetSettings = { sheet?: { formats?: Record<string, unknown> } & Record<string, unknown> } & Record<string, unknown>;

/** Save one tab's formats on the latest version of the document, every other setting kept. */
async function saveTabFormats(id: string, tabId: string, formats: SheetFormatEntry[]): Promise<void> {
    const latest = await getDocument(id) as StudioDocument & { settings?: SheetSettings };
    const sheet = latest.settings?.sheet ?? {};
    await updateDocument(id, {
        settings: { ...latest.settings, sheet: { ...sheet, formats: { ...(sheet.formats ?? {}), [tabId]: formats } } },
        expectedVersionId: latest.versionId,
    });
}

export default function useSheetFormats(id: string, host: SheetFormatHost) {
    const [error, setError] = useState<Error | null>(null);
    const hostRef = useRef(host);
    useLayoutEffect(() => { hostRef.current = host; });
    // One save after the other: each reads the version the one before it wrote.
    const chain = useRef<Promise<void>>(Promise.resolve());

    const write = useCallback((tab: string, before: SheetFormatEntry[], after: SheetFormatEntry[]) => {
        const shown = () => hostRef.current.activeTab === tab;
        if (shown()) hostRef.current.applyFormats(after);
        setError(null);
        chain.current = chain.current.then(() => saveTabFormats(id, tab, after)).catch((e: unknown) => {
            if (shown()) hostRef.current.applyFormats(before);
            setError(e instanceof Error ? e : new Error(String(e)));
        });
        return chain.current;
    }, [id]);

    /** Show `range` ("C2:D40") with `format` (null: plainly), as one undo step. */
    const setFormat = useCallback((range: string, format: SheetFormat | null) => {
        const { readOnly, activeTab: tab, formats: before } = hostRef.current;
        if (readOnly || !tab) return Promise.resolve();
        const after = withRangeFormat(before, range, format);
        if (!after) return Promise.resolve();
        hostRef.current.pushStep({ undo: () => { void write(tab, after, before); }, redo: () => { void write(tab, before, after); } });
        return write(tab, before, after);
    }, [write]);

    return { setFormat, error };
}
