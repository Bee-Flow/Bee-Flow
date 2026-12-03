// What kind of thing a library row is, at a glance: its icon and its colour, the same in the grid, the
// list and the type filter ("it is unclear which document is which"). The colour is the glyph's own ink
// (the theme's tokens, so it holds in light and dark: a customer document blue, a presentation orange, a
// spreadsheet green, a notebook honey, a page and a text block neutral); what lies behind it is never
// tinted: the badge and the card's desk are the neutral grey.

import { BookOpen, FilePenLine, FileText, Presentation, Sheet, TextCursorInput, type LucideIcon } from 'lucide-react';
import type { LibraryRow } from '../documentQueries';

export interface DocTypeLook {
    icon: LucideIcon;
    /** The icon's colour (a text class). */
    ink: string;
    /** The badge behind the icon (a background class): neutral. */
    tint: string;
    /** The desk a card's miniature lies on (a background class): neutral. */
    desk: string;
}

const TINT = 'bg-[var(--ui-bg-subtle)]';
const DESK = 'bg-[var(--ui-bg-subtle)]';
const NEUTRAL: DocTypeLook = { icon: FileText, ink: 'text-[var(--ui-text-muted)]', tint: TINT, desk: DESK };

const LOOKS: Record<string, DocTypeLook> = {
    page: NEUTRAL,
    presentation: { icon: Presentation, ink: 'text-[var(--ui-warning)]', tint: TINT, desk: DESK },
    spreadsheet: { icon: Sheet, ink: 'text-[var(--ui-success)]', tint: TINT, desk: DESK },
    notebook: { icon: BookOpen, ink: 'text-[var(--ui-accent-ink)]', tint: TINT, desk: DESK },
};

/** A customer document (and every laid-out type: quote, invoice, letter…). */
const DESIGNED: DocTypeLook = { icon: FilePenLine, ink: 'text-[var(--ui-info)]', tint: TINT, desk: DESK };

/** The look of a row: a text block by its kind, everything else by its type. */
export function docTypeLook(row: Pick<LibraryRow, 'docType' | 'kind'>): DocTypeLook {
    if (row.kind === 'section') return { ...NEUTRAL, icon: TextCursorInput };
    return LOOKS[row.docType] || DESIGNED;
}

/** The look of a type filter's value ('' all, 'designed' the laid-out documents). */
export function formatLook(format: string): DocTypeLook | null {
    if (!format) return null;
    return format === 'designed' ? DESIGNED : LOOKS[format] || null;
}
