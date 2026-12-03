// The way back up a drive folder: one button per level, the current level as plain text. Long trails keep the root
// and the last two levels, with the middle folded into "…".

import { ChevronRight } from 'lucide-react';
import { Fragment } from 'react';

export interface Crumb {
    key: string;
    label: string;
}

const LINK = 'max-w-[14rem] truncate min-h-8 pointer-coarse:min-h-11 px-1.5 -mx-0.5 rounded-md text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--item-hover-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]';

/** The indexes shown: all of a short trail, else the root, a gap, and the last two. */
function shownIndexes(length: number): Array<number | 'gap'> {
    if (length <= 4) return Array.from({ length }, (_, i) => i);
    return [0, 'gap', length - 2, length - 1];
}

export default function DriveBreadcrumb({ trail, label, onGo }: { trail: Crumb[]; label: string; onGo: (index: number) => void }) {
    const last = trail.length - 1;
    return (
        <nav aria-label={label} className="min-w-0">
            <ol className="m-0 p-0 list-none flex flex-wrap items-center gap-x-0.5 gap-y-1">
                {shownIndexes(trail.length).map((i, n) => (
                    <Fragment key={i === 'gap' ? 'gap' : trail[i].key}>
                        {n > 0 && <ChevronRight size={14} className="shrink-0 text-[var(--text-tertiary)]" aria-hidden="true" />}
                        <li className="min-w-0 flex">
                            {i === 'gap' && <span className="px-1 text-[13px] text-[var(--text-tertiary)]">…</span>}
                            {i !== 'gap' && i < last && (
                                <button type="button" className={LINK} title={trail[i].label} onClick={() => onGo(i)}>{trail[i].label}</button>
                            )}
                            {i === last && (
                                <span aria-current="location" className="max-w-[18rem] truncate px-1 py-1 text-[13px] font-semibold text-[var(--text-primary)]" title={trail[i].label}>{trail[i].label}</span>
                            )}
                        </li>
                    </Fragment>
                ))}
            </ol>
        </nav>
    );
}
