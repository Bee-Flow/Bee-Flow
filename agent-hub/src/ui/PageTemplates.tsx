import type React from 'react';
import { useState } from 'react';
import { cx, PAGE_COLUMN, TEXT_MD } from './cx';

/**
 * The page templates of the redesign (proposal 4.2). Each fixes one content
 * width so the sections of one area never differ: lists and settings 1280
 * (a settings section reads up to 960), boards/tables/editors full width.
 *
 * One column per page (GUI review R20): the template sets --ui-page-width on
 * its root, and the PageHeader's row, the tabs, the toolbar and the content
 * all sit in that column (PAGE_COLUMN): the title starts at the same x as the
 * list below it, on a laptop and on a 1920 screen alike, in the same order
 * (header, tabs, toolbar, content) on every page.
 *
 * CONTRACT (redesign round 2): pages compose these; the shell group may refine
 * spacing, the props stay as they are.
 */
interface PageProps {
    /** A PageHeader. */
    header: React.ReactNode;
    children: React.ReactNode;
    className?: string;
}

const SCROLL = 'min-h-0 flex-1 overflow-y-auto';
const PAD_Y = 'py-6 md:py-8';
const PAGE = 'flex h-full min-w-0 flex-col bg-[var(--ui-bg-surface)]';

/** The widths a page column takes: a list, a reading column, a list beside its side panel. */
// Lists and boards fill a laptop or large screen ("more container-filling"); forms stay narrower to read well.
const LIST_WIDTH = '[--ui-page-width:1280px]';
// Settings spans the page: its section list hangs at the left, beside the menu (a
// centred pair of list and form left a band of white on both sides).
const SETTINGS_WIDTH = '[--ui-page-width:100%]';

/** Tabs under the header, in the page's column. */
function TabsRow({ tabs }: { tabs: React.ReactNode }) {
    return <div className={cx('shrink-0', PAGE_COLUMN)}>{tabs}</div>;
}

/**
 * Library: one toolbar row, then a list or grid (Chats, Projects, Meetings, Documents, Agents, Cowork). Once the list
 * scrolls, a hairline under the header and tabs marks where it goes under them, so a row cut there reads as scrolled,
 * not as broken.
 */
export function LibraryPage({ header, tabs, toolbar, description, children, className }: PageProps & {
    /** A Tabs row under the header (Agents | Skills, Apps | Forms). */
    tabs?: React.ReactNode;
    /** One row: filter field, up to three filter dropdowns, sort, view switch. */
    toolbar?: React.ReactNode;
    /** One muted line, shown while the list is empty. */
    description?: React.ReactNode;
}) {
    const [scrolled, setScrolled] = useState(false);
    return (
        <div className={cx(PAGE, LIST_WIDTH, className)} data-testid="library-page">
            {header}
            {tabs ? <TabsRow tabs={tabs} /> : null}
            <div className={cx(SCROLL, 'border-t', scrolled ? 'border-[var(--ui-border)]' : 'border-transparent')} data-scrolled={scrolled || undefined}
                onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)} data-testid="library-page-scroll">
                <div className={cx(PAGE_COLUMN, PAD_Y)}>
                    {description ? <p className={cx('m-0 mb-4 text-[var(--ui-text-muted)]', TEXT_MD)}>{description}</p> : null}
                    {toolbar ? <div className="mb-4 flex min-h-[var(--ui-height-toolbar)] flex-wrap items-center gap-2">{toolbar}</div> : null}
                    {children}
                </div>
            </div>
        </div>
    );
}

/** Item page: header, underline tabs, content, optional right panel (Ask Bee) (meeting, project, agent, assignment). */
export function ItemPage({ header, tabs, aside, children, className, wide = false }: PageProps & {
    /** A Tabs row under the header. */
    tabs?: React.ReactNode;
    /** Optional right panel, e.g. "Ask Bee". */
    aside?: React.ReactNode;
    /** Full width content (boards); default is the 960 list width. */
    wide?: boolean;
}) {
    // The header and the tabs keep the list's 960 column, so they do not move when a tab shows a board (wide: the
    // content alone takes the full width). Beside a side panel everything starts at the left edge: centred in what
    // the panel leaves, the content would no longer line up with the header above, which spans the panel too.
    const besidePanel = !!aside && !wide;
    const content = wide ? 'w-full px-4 md:px-8' : besidePanel ? 'w-full max-w-[1280px] px-4 md:px-8' : PAGE_COLUMN;
    return (
        <div className={cx(PAGE, besidePanel ? '' : LIST_WIDTH, className)} data-testid="item-page">
            {header}
            {tabs ? <TabsRow tabs={tabs} /> : null}
            <div className="flex min-h-0 flex-1">
                <div className={SCROLL}>
                    <div className={cx(content, PAD_Y)}>{children}</div>
                </div>
                {aside ? <aside className="hidden w-[360px] shrink-0 border-l border-[var(--ui-border)] lg:block">{aside}</aside> : null}
            </div>
        </div>
    );
}

/** Editor: the page header is the editor bar; the content is full width (documents, sheets, decks, template fill-in). */
export function EditorPage({ header, children, className }: PageProps) {
    return (
        <div className={cx(PAGE, className)} data-testid="editor-page">
            {header}
            <div className="min-h-0 flex-1 overflow-auto">{children}</div>
        </div>
    );
}

/**
 * Settings: the section list at the far left under the title, and the section in a reading column centred in the
 * room beside it (Settings, Help).
 */
export function SettingsPage({ header, nav, children, className }: PageProps & {
    /** The section list; on a phone the page shows either the list or a section. */
    nav: React.ReactNode;
}) {
    return (
        <div className={cx(PAGE, SETTINGS_WIDTH, className)} data-testid="settings-page">
            {header}
            <div className={SCROLL}>
                <div className="flex min-h-full">
                    {/* The list starts under the title (its rows are inset by their own padding). No line beside it. */}
                    <nav className="hidden w-[240px] shrink-0 py-4 pl-5 pr-3 md:block">{nav}</nav>
                    {/* A reading column for the section (boxes 848 px wide read as an admin panel), in the middle of what is left. */}
                    <div className={cx('min-w-0 flex-1 px-4 md:px-8', PAD_Y)}>
                        <div className="mx-auto w-full max-w-[720px]" data-testid="settings-column">{children}</div>
                    </div>
                </div>
            </div>
        </div>
    );
}
