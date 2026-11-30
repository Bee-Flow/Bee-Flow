// What kind of thing a library row is, at a glance: its icon and its colour, the same in the grid, the
// list and the type filter (Tom, 2026-11-29: "it is unclear which document is which"). The colours are
// the theme's own tokens, so they hold in light and dark: a customer document blue, a presentation
// orange, a spreadsheet green, a notebook honey, a page and a text block neutral.

import { BookOpen, FilePenLine, FileText, Presentation, Sheet, TextCursorInput, type LucideIcon } from 'lucide-react';
import type { LibraryRow } from '../documentQueries';

export interface DocTypeLook {
    icon: LucideIcon;
    /** The icon's colour (a text class). */
    ink: string;
    /** The badge behind the icon (a background class). */
    tint: string;
    /** The desk a card's miniature lies on: the type's own soft colour (a background class). */
    desk: string;
}

const NEUTRAL: DocTypeLook = { icon: FileText, ink: 'text-[var(--ui-text-muted)]', tint: 'bg-[var(--ui-bg-selected)]', desk: 'bg-[var(--ui-bg-subtle)]' };

const LOOKS: Record<string, DocTypeLook> = {
    page: NEUTRAL,
    presentation: { icon: Presentation, ink: 'text-[var(--ui-warning)]', tint: 'bg-[var(--ui-warning-soft)]', desk: 'bg-[var(--ui-warning-soft)]' },
    spreadsheet: { icon: Sheet, ink: 'text-[var(--ui-success)]', tint: 'bg-[var(--ui-success-soft)]', desk: 'bg-[var(--ui-success-soft)]' },
    notebook: { icon: BookOpen, ink: 'text-[var(--ui-accent-ink)]', tint: 'bg-[var(--ui-accent-soft)]', desk: 'bg-[var(--ui-accent-soft)]' },
};

/** A customer document (and every laid-out type: quote, invoice, letter…). */
const DESIGNED: DocTypeLook = { icon: FilePenLine, ink: 'text-[var(--ui-info)]', tint: 'bg-[var(--ui-info-soft)]', desk: 'bg-[var(--ui-info-soft)]' };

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
