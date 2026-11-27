import type React from 'react';
import { cx } from './cx';

/**
 * The page templates of the redesign (proposal 4.2). Each fixes one content
 * width so the sections of one area never differ: reading/forms 720, lists
 * 960, boards/tables/editors full width.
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
const PAD = 'px-4 py-6 sm:px-8';

/** Library: one toolbar row, then a list or grid (Chats, Projects, Meetings, Documents, Agents, Cowork). */
export function LibraryPage({ header, toolbar, description, children, className }: PageProps & {
    /** One row: filter field, up to three filter dropdowns, sort, view switch. */
    toolbar?: React.ReactNode;
    /** One muted line, shown while the list is empty. */
    description?: React.ReactNode;
}) {
    return (
        <div className={cx('flex h-full min-w-0 flex-col', className)} data-testid="library-page">
            {header}
            <div className={SCROLL}>
                <div className={cx('mx-auto w-full max-w-[960px]', PAD)}>
                    {description ? <p className="m-0 mb-4 text-[var(--ui-text-muted)]">{description}</p> : null}
                    {toolbar ? <div className="mb-4 flex flex-wrap items-center gap-2">{toolbar}</div> : null}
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
    return (
        <div className={cx('flex h-full min-w-0 flex-col', className)} data-testid="item-page">
            {header}
            {tabs ? <div className="shrink-0 border-b border-[var(--ui-border)] px-4 sm:px-8">{tabs}</div> : null}
            <div className="flex min-h-0 flex-1">
                <div className={SCROLL}>
                    <div className={cx('w-full', wide ? '' : 'mx-auto max-w-[960px]', PAD)}>{children}</div>
                </div>
                {aside ? <aside className="hidden w-[360px] shrink-0 border-l border-[var(--ui-border)] lg:block">{aside}</aside> : null}
            </div>
        </div>
    );
}

/** Editor: the page header is the editor bar; the content is full width (documents, sheets, decks, template fill-in). */
export function EditorPage({ header, children, className }: PageProps) {
    return (
        <div className={cx('flex h-full min-w-0 flex-col', className)} data-testid="editor-page">
            {header}
            <div className="min-h-0 flex-1 overflow-auto">{children}</div>
        </div>
    );
}

/** Settings: a 200 px sub-navigation and a form column of at most 680 (Settings, Help). */
export function SettingsPage({ header, nav, children, className }: PageProps & {
    /** The section list; on a phone the page shows either the list or a section. */
    nav: React.ReactNode;
}) {
    return (
        <div className={cx('flex h-full min-w-0 flex-col', className)} data-testid="settings-page">
            {header}
            <div className="flex min-h-0 flex-1">
                <nav className="hidden w-[200px] shrink-0 overflow-y-auto border-r border-[var(--ui-border)] p-3 md:block">{nav}</nav>
                <div className={SCROLL}>
                    <div className={cx('w-full max-w-[680px]', PAD)}>{children}</div>
                </div>
            </div>
        </div>
    );
}
