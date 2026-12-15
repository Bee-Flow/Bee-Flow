import { BadgeCheck, Headset, NotebookPen, PanelsTopLeft, type LucideIcon } from 'lucide-react';
import { AppGlyph, categoryGlyphFor } from './appGlyphs';

const builtin: Record<string, LucideIcon> = {
    approvals: BadgeCheck,
    'meeting-notes': NotebookPen,
    support: Headset,
    msgraph: PanelsTopLeft,
};

export default function EventSourceIcon({ id, size = 19 }: { id: string; size?: number }) {
    const Glyph = builtin[id];
    return (
        <span className="grid place-items-center size-6 shrink-0 text-[var(--type-trigger)]" aria-hidden>
            {Glyph ? <Glyph size={size} /> : id === 'nextcloud'
                ? categoryGlyphFor('Nextcloud', size)
                : <AppGlyph integrationId={id} size={size} />}
        </span>
    );
}
