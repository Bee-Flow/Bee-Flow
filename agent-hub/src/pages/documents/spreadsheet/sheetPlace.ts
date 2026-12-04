// Where the reader is in a spreadsheet open beside the chat: the tab on screen and the selected cells.
// The editor publishes it as it changes; the chat request reads it when it is sent (sidePanelPayload),
// so "these cells" in a question means what is selected right then.

import { useEffect } from 'react';
import type { SelectionKind } from './sheetModel';

export interface SheetPlace {
    tab?: string;
    selection: string;
    selectionKind: SelectionKind;
}

const places = new Map<string, SheetPlace>();

export function publishSheetPlace(documentId: string, place: SheetPlace): void {
    places.set(documentId, place);
}

export function clearSheetPlace(documentId: string): void {
    places.delete(documentId);
}

export function sheetPlaceOf(documentId: string): SheetPlace | null {
    return places.get(documentId) ?? null;
}

/** Beside the chat (`active`), keep the published place up to date; forget it when the sheet closes. */
export function useSheetPlace(documentId: string, active: boolean, place: SheetPlace): void {
    const { tab, selection, selectionKind } = place;
    useEffect(() => {
        if (active) publishSheetPlace(documentId, { tab, selection, selectionKind });
        else clearSheetPlace(documentId);
    }, [documentId, active, tab, selection, selectionKind]);
    useEffect(() => () => clearSheetPlace(documentId), [documentId]);
}
