// Text selected in a presentation open beside the chat: which slide, which field, the words. The deck
// editor publishes it while it is in the panel (useDeckSelectionChannel); the composer shows it as a chip
// ("Slide 3 · “Minder reistijd…”", removable, gone once the message is sent) and the chat request takes it
// along with the open document (sidePanelPayload.ts → server core/documents/slideSelection.mts), so
// "make this shorter" changes that text and no other slide. One panel at a time: one selection.

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { firstWords } from '@/components/chat/sideFile/selectionChips';
import { parseOutline } from './deckOutline';

export type DeckField = 'cover' | 'title' | 'point' | 'outline';

export interface DeckSelection {
    /** 0: the presentation's title; 1…: the slides, numbered as the form numbers them. */
    slide: number;
    field: DeckField;
    /** Which point of the slide, from 1 (a point only). */
    point?: number;
    /** The selected words. */
    text: string;
    /** The whole field (or outline line) the words are in. */
    line?: string;
}

interface Held { documentId: string; selection: DeckSelection }

let held: Held | null = null;
const listeners = new Set<() => void>();
const changed = () => { for (const l of listeners) l(); };

export function publishDeckSelection(documentId: string, selection: DeckSelection): void {
    held = { documentId, selection };
    changed();
}

/** Forget the selection (of this document only, when one is named). */
export function clearDeckSelection(documentId?: string): void {
    if (!held || (documentId && held.documentId !== documentId)) return;
    held = null;
    changed();
}

export function deckSelectionOf(documentId: string): DeckSelection | null {
    return held && held.documentId === documentId ? held.selection : null;
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const snapshot = () => held;

/** The selection held now, for the composer's chip. */
export function useDeckSelection(): Held | null {
    return useSyncExternalStore(subscribe, snapshot, snapshot);
}

type T = (key: string, fallback: string, params?: Record<string, unknown>) => string;

/** The chip's label: "Slide 3 · “Minder reistijd…”", or the quote alone for the presentation's title. */
export function deckSelectionLabel(selection: DeckSelection, t: T): string {
    const text = firstWords(selection.text);
    if (selection.slide < 1) return t('chat_file_viewer.chip_quote', '“{text}”', { text });
    return t('chat_file_viewer.chip_object', 'Slide {slide} · {what}', { slide: selection.slide, what: `“${text}”` });
}

/** Where a place in the outline text is: its slide (0 before the first) and the line it is on. */
export function outlinePlace(text: string, caret: number): { slide: number; line: string } {
    const lines = text.split('\n');
    const at = text.slice(0, Math.max(0, caret)).split('\n').length - 1;
    const outline = parseOutline(text);
    let row = outline.preamble.length;
    let slide = 0;
    for (const block of outline.blocks) {
        if (at < row) break;
        slide += 1;
        row += 1 + block.body.length;
    }
    return { slide, line: lines[at] ?? '' };
}

/**
 * Beside the chat (`active`), the deck editor's callback for a selection: it publishes one, or forgets it
 * (null). Nothing is published elsewhere, and the selection goes when the editor closes.
 */
export function useDeckSelectionChannel(documentId: string, active: boolean): ((selection: DeckSelection | null) => void) | undefined {
    useEffect(() => () => clearDeckSelection(documentId), [documentId]);
    const report = useCallback((selection: DeckSelection | null) => {
        if (selection) publishDeckSelection(documentId, selection);
        else clearDeckSelection(documentId);
    }, [documentId]);
    return active ? report : undefined;
}
