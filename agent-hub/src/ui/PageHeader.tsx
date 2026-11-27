import type React from 'react';
import { cx, TEXT_SM } from './cx';

/**
 * PageHeader: the one header every page has (proposal 4.1). 56 px; left the
 * page title for a top-level place, or a breadcrumb for a nested page; then
 * the home chip on item pages; right at most one primary action, at most two
 * secondary actions, then the "more" menu. No counts, icon tiles or
 * descriptions in the header: a description is one muted line under it.
 *
 * CONTRACT (redesign round 2): every page uses this; the shell group owns the
 * final look, the props stay as they are.
 */
export interface Crumb {
    label: string;
    /** Navigates to the parent page; the last crumb has none. */
    onClick?: () => void;
}

export interface PageHeaderProps {
    /** Top-level place title, or the item's own name on a nested page. */
    title: string;
    /** Parent pages, outermost first ("Projects"); the title is the last crumb. */
    crumbs?: Crumb[];
    /** The item's home (private / project / organisation): a HomeChip. */
    home?: React.ReactNode;
    /** At most one primary Button. */
    primary?: React.ReactNode;
    /** At most two secondary Buttons/IconButtons. */
    secondary?: React.ReactNode;
    /** The "more" Menu for everything else. */
    more?: React.ReactNode;
    className?: string;
}

export function PageHeader({ title, crumbs = [], home, primary, secondary, more, className }: PageHeaderProps) {
    return (
        <header
            className={cx(
                'flex h-[var(--ui-height-header,56px)] shrink-0 items-center gap-3 border-b border-[var(--ui-border)] bg-[var(--ui-bg)] px-4 sm:px-8',
                className,
            )}
            data-testid="page-header"
        >
            <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5">
                <ol className="m-0 flex min-w-0 list-none items-center gap-1.5 p-0">
                    {crumbs.map((c) => (
                        <li key={c.label} className={cx('flex shrink-0 items-center gap-1.5 text-[var(--ui-text-muted)]', TEXT_SM)}>
                            {c.onClick ? (
                                <button type="button" onClick={c.onClick} className="rounded px-0.5 hover:text-[var(--ui-text)]">{c.label}</button>
                            ) : <span>{c.label}</span>}
                            <span aria-hidden="true">/</span>
                        </li>
                    ))}
                    <li className="min-w-0">
                        <h1 className="m-0 truncate text-[length:var(--ui-text-lg,18px)] font-semibold text-[var(--ui-text)]" aria-current={crumbs.length > 0 ? 'page' : undefined}>
                            {title}
                        </h1>
                    </li>
                </ol>
            </nav>
            {home ? <div className="shrink-0">{home}</div> : null}
            <div className="ml-auto flex shrink-0 items-center gap-2">
                {secondary}
                {primary}
                {more}
            </div>
        </header>
    );
}
