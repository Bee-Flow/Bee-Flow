// The heading of a section of the menu that folds (Pinned, a person's own category): its name, the chevron, and
// optionally a menu at its end. The choice to fold is remembered per person.
import { ChevronDown } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { SECTION_LBL, readExpanded, writeExpanded } from './sidebarTokens';

export function useFold(key: string): [boolean, () => void] {
    const [open, setOpen] = useState(() => readExpanded(key, true));
    return [open, () => setOpen(v => { writeExpanded(key, !v); return !v; })];
}

export function SectionHeading({ id, label, open, onToggle, trailing }: { id: string; label: string; open: boolean; onToggle: () => void; trailing?: ReactNode }) {
    return (
        <h2 className="group/heading m-0 sticky top-0 [z-index:1] flex items-center bg-[var(--ui-bg-app)]">
            <button
                type="button"
                onClick={onToggle}
                aria-expanded={open}
                aria-controls={id}
                className="min-w-0 flex-1 flex items-center justify-between gap-2 px-2.5 h-8 rounded-[var(--ui-radius-md)] select-none hover:bg-[var(--ui-bg-hover)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]"
            >
                <span className={`truncate ${SECTION_LBL}`}>{label}</span>
                <ChevronDown aria-hidden="true" className={`w-3.5 h-3.5 shrink-0 text-[var(--ui-text-subtle)] transition-transform ${open ? '' : '-rotate-90'}`} />
            </button>
            {trailing && (
                <span className="shrink-0 opacity-0 transition-opacity focus-within:opacity-100 group-hover/heading:opacity-100 has-[[aria-expanded=true]]:opacity-100 pointer-coarse:opacity-100">{trailing}</span>
            )}
        </h2>
    );
}
