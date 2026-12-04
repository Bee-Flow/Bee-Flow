import type React from 'react';
import { ChevronLeft, Menu as MenuIcon, Search } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { EditableTitle } from './EditableTitle';
import { IconButton } from './IconButton';
import { ControlSizeContext } from './controlSize';
import { cx, FOCUS_RING, PAGE_COLUMN, TEXT_SM } from './cx';
import { usePhoneMenu, useReportPageHeader, useShellSearch } from './shellChrome';

/**
 * PageHeader: the one header every page has (proposal 4.1). 56 px, with no line
 * under it (GUI review 2026-11-30: the page is one surface); left the page title
 * (20 px) for a top-level place, or a breadcrumb for a nested page, where the
 * item's own name is 16 px because the page shows it again; then
 * the home chip on item pages; right at most one primary action, at most two
 * secondary actions, then the "more" menu, all at the same 28 px (ControlSizeContext)
 * so the action sits the same on every page. No counts, icon tiles or descriptions in the header: a description is one muted line under it.
 *
 * On a phone (4.8) the same header is the top bar: the menu button that opens
 * the sidebar drawer, the title (the breadcrumb folds to one back arrow to the
 * nearest parent), the search and the page's actions. The breadcrumb is the
 * only back affordance a page has; a page never has a close X.
 *
 * CONTRACT (redesign round 2): every page uses this; the shell group owns the
 * final look, the props stay as they are.
 */
interface Crumb {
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
    /** One small control right after the title, on a laptop or larger: a switcher to a sibling item (another project). */
    titleAction?: React.ReactNode;
    /** Shown as the tooltip of the title (a one-line explanation that does not need a line on the page). */
    titleHint?: string;
    /** Renames the item where its title stands; without it the title is plain text. */
    onRename?: (name: string) => void;
    /** Makes the title a way back to the place's start (its whole list); `titleHint` says so. */
    onTitleClick?: () => void;
    /** At most one primary Button. */
    primary?: React.ReactNode;
    /** At most two secondary Buttons/IconButtons. */
    secondary?: React.ReactNode;
    /** The "more" Menu for everything else. */
    more?: React.ReactNode;
    className?: string;
}

function PageTitle({ title, nested, hint, onRename, onClick }: { title: string; nested: boolean; hint?: string; onRename?: (name: string) => void; onClick?: () => void }) {
    return (
        <h1
            className={cx(
                'm-0 font-semibold text-[var(--ui-text)]',
                onRename ? 'min-w-0' : 'truncate',
                nested
                    ? 'text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)]'
                    : 'text-[length:var(--ui-text-xl)] leading-[var(--ui-leading-xl)] tracking-[-0.01em] md:text-[length:var(--ui-text-2xl)] md:leading-[var(--ui-leading-2xl)]',
            )}
            aria-current={nested ? 'page' : undefined}
            title={onRename || onClick ? undefined : hint ?? title}
        >
            {onRename ? <EditableTitle title={title} onRename={onRename} />
                : onClick ? <button type="button" onClick={onClick} title={hint} className={cx('max-w-full truncate rounded-[var(--ui-radius-sm)] text-left hover:text-[var(--ui-text-muted)]', FOCUS_RING)}>{title}</button>
                    : title}
        </h1>
    );
}

export function PageHeader({ title, crumbs = [], home, titleAction, titleHint, onRename, onTitleClick, primary, secondary, more, className }: PageHeaderProps) {
    const { t } = useTranslation();
    const openMenu = usePhoneMenu();
    const openSearch = useShellSearch();
    useReportPageHeader();
    const parent = crumbs.length > 0 ? crumbs[crumbs.length - 1] : null;
    return (
        <header
            className={cx('h-[var(--ui-height-header)] shrink-0 bg-[var(--ui-bg-surface)]', className)}
            data-testid="page-header"
        >
            {/* The row keeps the content's column (the page template's --ui-page-width): the title starts where the list does. */}
            <div className={cx('flex h-full min-w-0 items-center gap-2 md:gap-3', PAGE_COLUMN)} data-testid="page-header-row">
                {openMenu && (
                    <IconButton icon={MenuIcon} label={t('trust_ui.phone.open_menu', 'Open the menu')} onClick={openMenu} className="md:hidden" data-testid="phone-menu-button" />
                )}
                {parent?.onClick && (
                    <IconButton
                        icon={ChevronLeft}
                        label={t('shell.back_to', 'Back to {place}', { place: parent.label })}
                        onClick={parent.onClick}
                        className="md:hidden"
                        data-testid="page-header-back"
                    />
                )}
                <nav aria-label={t('shell.breadcrumb', 'Breadcrumb')} className="flex min-w-0 flex-1 items-center md:flex-none">
                    <ol className="m-0 flex min-w-0 list-none items-center gap-1.5 p-0">
                        {crumbs.map((c) => (
                            <li key={c.label} className={cx('hidden shrink-0 items-center gap-1.5 text-[var(--ui-text-muted)] md:flex', TEXT_SM)}>
                                {c.onClick ? (
                                    <button type="button" onClick={c.onClick} className={cx('rounded-[var(--ui-radius-sm)] px-0.5 hover:text-[var(--ui-text)] hover:underline', FOCUS_RING)}>{c.label}</button>
                                ) : <span>{c.label}</span>}
                                <span aria-hidden="true">/</span>
                            </li>
                        ))}
                        <li className="flex min-w-0 items-center gap-0.5">
                            <PageTitle title={title} nested={crumbs.length > 0} hint={titleHint} onRename={onRename} onClick={onTitleClick} />
                            {titleAction ? <span className="hidden shrink-0 md:inline-flex">{titleAction}</span> : null}
                        </li>
                    </ol>
                </nav>
                {home ? <div className="min-w-0 max-w-[40%] shrink md:max-w-none">{home}</div> : null}
                <ControlSizeContext.Provider value="sm">
                    <div className="ml-auto flex shrink-0 items-center gap-1 md:gap-2">
                        {openMenu && openSearch && (
                            <IconButton icon={Search} label={t('shell.search', 'Search')} onClick={openSearch} className="md:hidden" data-testid="phone-search-button" />
                        )}
                        {secondary}
                        {primary}
                        {more}
                    </div>
                </ControlSizeContext.Provider>
            </div>
        </header>
    );
}
