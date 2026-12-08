// One row of the Documents overview, on the shared file row (components/files/FileVersionRow): the type glyph in
// its colour, the name, one quiet line under it when there is something to say (what a Bee Flow kind is, how many
// versions, where it came from when that is not the reader: a chat, a colleague), then the columns Where and Changed
// on a wide list (on a narrow one the line says when) and the row's menu. Rows with the same name fold under the
// newest one ("+2 with the same name"); a document found by its text shows the matching snippet.
import { useState, type ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import FileVersionRow, { type FileVersionRowProps } from '@/components/files/FileVersionRow';
import { NameMatch } from '@/components/files/fileParts';
import { fileWhen } from '@/components/chat/sources/fileRowParts';
import { cx, FOCUS_RING, TEXT_XS } from '@/ui/cx';
import { Menu, useRowContextMenu, type MenuItem } from '@/ui/Menu';
import { FileText, Pencil } from 'lucide-react';
import { editBeeFlowDocument } from './editDocument';
import type { LibraryRow, People } from '../documentQueries';
import type { DocumentActs, DocumentRights } from '../library/documentMenu';
import { kindOfFamily } from './families';
import type { LibraryItem, OverviewItem, TextItem } from './overviewItems';
import { alsoAsLabel, fileKindLabel, useKindLabel, useNotedOrigin, useOriginLabel, useProjectWhere, useWhereLabel } from './overviewWords';
import { useFileMenu, useRowMenu, type FileActs } from './rowMenu';
import { libraryTimeline, useLibraryFile, versionNumbers } from './libraryFile';
import { libraryFileDownloadUrl } from '@/api/libraryFilesApi';
import { BOX_SLOT, CELL, COLUMNS, MENU_SLOT, QUIET, UnderName } from './rowParts';
import ChatRow, { chatRowWords, type ChatRowActs } from './ChatRow';
import SharedWith, { sharedByReader } from './SharedWith';

export interface RowContext {
    me: string | null;
    people: People;
    query: string;
    acts: DocumentActs<LibraryRow>;
    rights: Omit<DocumentRights, 'busy'>;
    onOpen: (item: OverviewItem) => void;
    /** The rows ticked for filing several at once (the rows the reader owns). */
    selection?: { ids: readonly string[]; set: (ids: string[]) => void };
    /** What the rows of chat files can do. */
    chat?: ChatRowActs;
    /** What a library file's row can do: open it (at a version) on the right, Edit, download, make a text of it. */
    files?: FileActs & { open: (item: LibraryItem, version: number | null) => void };
    /** The text made from a library file, by the file's id: it sits inside the file's row. */
    textCopies?: ReadonlyMap<string, LibraryRow>;
    /** A place's own menu for a row (a project's, with its pins), built on the same document menu. */
    menuOf?: (item: LibraryItem) => MenuItem[];
    /** What a place shows in the Where column instead (a project: who added it). */
    whereOf?: (item: LibraryItem) => string;
    /** What a place adds at the end of a row (a project: who has it open, a dot for what changed). */
    trailingOf?: (item: LibraryItem) => ReactNode;
    /** The row's test id where a place names its rows its own way. */
    testIdOf?: (item: LibraryItem) => string;
    /** Show a Bee Flow document read-only on the right (a click on its row or card); without it a click opens the editor. */
    preview?: (item: LibraryItem) => void;
    /** Beside an open file: one calm line per name (CompactRow), the open one marked as the current one. */
    compact?: boolean;
    /** The item open beside the list. */
    currentId?: string | null;
}

/** A row folded under a name opens as it would as a row of its own: a file or a Bee Flow kind on the right, a chat's file in its panel. */
function openFolded(item: OverviewItem, ctx: RowContext): void {
    if (item.source === 'library') openLibraryItem(item, ctx);
    else if (item.source !== 'text' && ctx.chat) ctx.chat.onOpenFile(item, null);
    else ctx.onOpen(item);
}

/** The other rows of the same name: each its own document, opened on its own, saying what it is and where it came from. */
export function SameNameList({ items, ctx }: { items: OverviewItem[]; ctx: RowContext }) {
    const { t, locale } = useTranslation();
    const words = useWordsOf(ctx);
    const inProject = useProjectWhere();
    const lineOf = (item: OverviewItem): string => {
        if (item.source === 'library') { const w = words(item); return [w.kind, w.origin, w.when].join(' · '); }
        if (item.source === 'text') return [words.kindLabel({ docType: item.hit.docType || '' }).kind, fileWhen(item.updatedAt ?? undefined, t, locale)].join(' · ');
        const w = chatRowWords(item, t, locale, inProject);
        return [w.kind, w.origin, w.when].join(' · ');
    };
    return (
        <ul className="m-0 flex list-none flex-col border-l border-[var(--ui-border)] p-0 pl-3" data-testid="same-name-rows">
            {items.map((item) => (
                <li key={item.id}>
                    <button type="button" onClick={() => openFolded(item, ctx)}
                        className={cx('flex min-h-9 w-full min-w-0 items-center gap-2 rounded-[var(--ui-radius-sm)] px-2 text-left hover:bg-[var(--ui-bg-subtle)] pointer-coarse:min-h-[var(--ui-height-control-touch)]', TEXT_XS, FOCUS_RING)}>
                        <span className="min-w-0 shrink truncate font-medium text-[var(--ui-text)]">{item.name}</span>
                        <span className="min-w-0 truncate text-[var(--ui-text-muted)]">{lineOf(item)}</span>
                    </button>
                </li>
            ))}
        </ul>
    );
}

/** The Bee Flow copy made from a file (a text of a Word file), opened from the file's menu. */
function copyItem(item: LibraryItem, ctx: RowContext, label: (docType: string) => string): MenuItem[] {
    const copy = ctx.textCopies?.get(item.row.id);
    if (!copy) return [];
    return [{ id: 'copy', label: label(copy.docType), icon: FileText, onSelect: () => openLibraryItem({ ...item, id: copy.id, name: copy.name, row: copy }, ctx) }];
}

/** A row's menu: the place's own, a file's (with Edit, Download, a text of it, its Bee Flow copy), or the document menu. */
export function menuItemsOf(item: LibraryItem, ctx: RowContext, use: { open: () => void; menu: ReturnType<typeof useRowMenu>; fileMenu: ReturnType<typeof useFileMenu>; edit: string; editInChat: string; also?: (docType: string) => string }): MenuItem[] {
    const own = ownMenuOf(item, ctx, use);
    const items = use.also ? [...own.slice(0, 2), ...copyItem(item, ctx, use.also), ...own.slice(2)] : own;
    if (!ctx.preview || !isBeeFlowKind(item) || item.row.archived || ctx.rights.archived) return items;
    // Where a click shows a document on the right: Edit first (a chat with it beside it, as for a file), then the way
    // into its own editor, which says so.
    const edit: MenuItem = { id: 'edit', label: use.editInChat, icon: Pencil, onSelect: () => editBeeFlowDocument(item.row.id, use.open, item.row.projectId ?? null) };
    return [edit, ...items.map((i) => (i.id === 'open' ? { ...i, label: use.edit } : i))];
}

function ownMenuOf(item: LibraryItem, ctx: RowContext, use: { open: () => void; menu: ReturnType<typeof useRowMenu>; fileMenu: ReturnType<typeof useFileMenu> }): MenuItem[] {
    // A file's Open shows it on the right, as a click on its row does: the editor is for Bee Flow documents.
    const files = ctx.files;
    if (files && item.row.docType === 'file') {
        const items = ctx.menuOf ? ctx.menuOf(item) : use.fileMenu(item.row, { ...ctx.acts, open: use.open }, ctx.rights, files);
        return items.map((i) => (i.id === 'open' ? { ...i, onSelect: () => files.open(item, null) } : i));
    }
    if (ctx.menuOf) return ctx.menuOf(item);
    return use.menu(item.row, { ...ctx.acts, open: use.open }, ctx.rights);
}

/** Open a library row: a file on the right (at a version), a Bee Flow document read-only beside it, a notebook in its workspace. */
export function openLibraryItem(item: LibraryItem, ctx: Pick<RowContext, 'files' | 'preview' | 'onOpen'>, version: number | null = null): void {
    if (ctx.files && item.row.docType === 'file') ctx.files.open(item, version);
    else if (ctx.preview && isBeeFlowKind(item)) ctx.preview(item);
    else ctx.onOpen(item);
}

/** A text, a designed document, a presentation or a spreadsheet: shown read-only on the right, changed in its editor. */
const isBeeFlowKind = (item: LibraryItem): boolean => item.row.docType !== 'file' && item.row.docType !== 'notebook';

/** A library row's menu items: the one list behind its three-dot button and its right-click menu. */
function useRowItems(item: LibraryItem, ctx: RowContext): MenuItem[] {
    const { t } = useTranslation();
    const menu = useRowMenu();
    const fileMenu = useFileMenu();
    const open = () => ctx.onOpen(item);
    return menuItemsOf(item, ctx, { open, menu, fileMenu, edit: t('documents_overview.open_in_editor', 'Open in editor'), editInChat: t('documents_overview.edit', 'Edit'), also: (docType) => alsoAsLabel(docType, t) });
}

function RowMenu({ item, items }: { item: LibraryItem; items: MenuItem[] }) {
    const { t } = useTranslation();
    if (!items.length) return <span className={MENU_SLOT} aria-hidden="true" />;
    return (
        <span data-row-menu className="relative z-10 shrink-0">
            <Menu items={items} label={t('documents_overview.row.more', 'More actions for {name}', { name: item.name })} />
        </span>
    );
}

/** Whether the reader may tick this row for filing: a row of their own, outside the archive, not managed. */
const selectable = (item: LibraryItem, ctx: RowContext): boolean => (
    !!ctx.selection && !ctx.rights.archived && !item.row.managed && item.row.userId === ctx.me
);

/** The box that ticks a row for filing (FileVersionRow puts it in the glyph's place, shown on hover and while anything is ticked). */
function SelectBox({ item, sel }: { item: LibraryItem; sel: NonNullable<RowContext['selection']> }) {
    const { t } = useTranslation();
    const row = item.row;
    return (
        <input type="checkbox" checked={sel.ids.includes(row.id)} aria-label={t('documents.library.select', 'Select {name}', { name: row.name })}
            className="relative z-10 shrink-0" onChange={(e) => sel.set(e.target.checked ? [...sel.ids, row.id] : sel.ids.filter((x) => x !== row.id))} />
    );
}

/** The select box of a row and the room it takes on a touch screen: rows without a box keep that room there. */
function selectOf(item: LibraryItem, ctx: RowContext): Pick<FileVersionRowProps, 'select' | 'selecting' | 'leading'> {
    const sel = ctx.selection;
    if (!sel || ctx.rights.archived) return {};
    if (!selectable(item, ctx)) return { leading: <span className={BOX_SLOT} aria-hidden="true" /> };
    return { select: <SelectBox item={item} sel={sel} />, selecting: sel.ids.length > 0 };
}

/** A file's versions for its row: the numbers from the list, the details once they are unfolded and read. */
function useFileVersions(item: LibraryItem, me: string | null) {
    const { t, locale } = useTranslation();
    const [open, setOpen] = useState(false);
    const isFile = item.row.docType === 'file';
    const file = useLibraryFile(isFile ? item.row.id : null, open);
    const versions = !isFile ? [] : file.data
        ? libraryTimeline({ id: item.row.id, name: item.name, view: file.data, me }, t, locale)
        : versionNumbers(item.row.file?.version ?? 1);
    return { versions, onVersionsOpen: isFile ? setOpen : undefined };
}

/**
 * The words of a library row: its type (a file by its family), what a Bee Flow kind is ("Designed document · Quote";
 * a file says it with its glyph and extension: null), where it came from, the same only when it says something
 * (`noted`), when.
 */
export function useWordsOf(ctx: Pick<RowContext, 'me' | 'people'>) {
    const { t, locale } = useTranslation();
    const kindLabel = useKindLabel();
    const origin = useOriginLabel(ctx.me, ctx.people);
    const noted = useNotedOrigin(ctx.me, ctx.people);
    return Object.assign((item: LibraryItem) => {
        const isFile = item.row.docType === 'file';
        const label = isFile ? { kind: fileKindLabel(item.family, t), detail: null } : kindLabel(item.row);
        const own = isFile ? null : [label.kind, label.detail].filter(Boolean).join(' · ');
        return { ...label, own, origin: origin(item.row), noted: noted(item.row), when: fileWhen(item.updatedAt ?? undefined, t, locale) };
    }, { kindLabel });
}

/** A row's quiet line: on a wide list what it is and where it came from, on a narrow one what it is and when. */
const quietLine = (words: ReturnType<ReturnType<typeof useWordsOf>>) => ({
    wide: [words.own, words.noted].filter(Boolean).join(' · '),
    narrow: [words.own, words.when].filter(Boolean).join(' · '),
});

function LibraryRowView({ item, same, ctx }: { item: LibraryItem; same: OverviewItem[]; ctx: RowContext }) {
    const { t } = useTranslation();
    const where = useWhereLabel(ctx.me);
    const words = useWordsOf(ctx)(item);
    const { versions, onVersionsOpen } = useFileVersions(item, ctx.me);
    const files = item.row.docType === 'file' ? ctx.files : undefined;
    const items = useRowItems(item, ctx);
    const pointerMenu = useRowContextMenu(items);
    const fold = same.length ? {
        // Quiet words in the line under the name, not a pill: a bare "+7" read as if an upload had been merged.
        label: t('documents_overview.row.same_name', '+{count} with the same name', { count: same.length }),
        content: <SameNameList items={same} ctx={ctx} />,
    } : null;
    const name = item.name || t('documents_overview.row.locked', 'Locked file');
    // A file downloads from its row as a chat's file does; the other kinds keep the room, so the columns line up.
    const download = files && item.name ? { href: libraryFileDownloadUrl(item.row.id), fileName: item.name, label: t('chat_sources.download', 'Download {name}', { name: item.name }) } : null;
    return (
        <FileVersionRow id={item.id} name={name} kind={kindOfFamily(item.family)} inked badgeUnderName calm fold={fold} query={ctx.query}
            versions={versions} onVersionsOpen={onVersionsOpen} testId={ctx.testIdOf?.(item) ?? `library-row-${item.id}`} {...selectOf(item, ctx)} onContextMenu={pointerMenu.onContextMenu}
            dragId={selectable(item, ctx) ? item.id : undefined}
            download={download} downloadOnHover
            onOpen={(line) => openLibraryItem(item, ctx, line ? line.version : null)}
            selected={ctx.selection?.ids.includes(item.id)}
            origin={<UnderName {...quietLine(words)} />}
            trailing={(
                <>
                    <span className={COLUMNS}>
                        <WhereCell item={item} ctx={ctx} text={ctx.whereOf ? ctx.whereOf(item) : where(item.row)} />
                        <span className={CELL}>{words.when}</span>
                    </span>
                    {ctx.trailingOf?.(item)}
                    <RowMenu item={item} items={items} />
                    {pointerMenu.menu}
                </>
            )} />
    );
}

/** The Where column: a document the reader shares names its people on hover and opens Share on a click. */
function WhereCell({ item, ctx, text }: { item: LibraryItem; ctx: RowContext; text: string }) {
    const share = ctx.acts.share;
    if (!share || !sharedByReader(item.row, ctx.me)) return <span className={CELL}>{text}</span>;
    return (
        <span className={cx('flex min-w-0 text-[var(--ui-text-muted)]', TEXT_XS)}>
            <SharedWith row={item.row} label={text} onShare={() => share(item.row)} className="max-w-[144px]" />
        </span>
    );
}

function TextRowView({ item, ctx }: { item: TextItem; ctx: RowContext }) {
    const { t, locale } = useTranslation();
    const when = fileWhen(item.updatedAt ?? undefined, t, locale);
    const where = useWhereLabel(ctx.me);
    return (
        <FileVersionRow id={item.id} name={item.name} kind={kindOfFamily(item.family)} inked badgeUnderName calm versions={[]} onOpen={() => ctx.onOpen(item)} testId={`library-row-${item.id}`}
            leading={ctx.selection && !ctx.rights.archived ? <span className={BOX_SLOT} aria-hidden="true" /> : null}
            origin={<div className={QUIET} data-testid="snippet-match"><span className="truncate"><NameMatch name={item.hit.snippet || ''} query={ctx.query} /></span></div>}
            trailing={(
                <>
                    <span className={COLUMNS}>
                        <span className={CELL}>{item.hit.projectId ? where({ projectId: item.hit.projectId, userId: '' }) : ''}</span>
                        <span className={CELL}>{when}</span>
                    </span>
                    <span className={MENU_SLOT} aria-hidden="true" />
                </>
            )} />
    );
}

export default function OverviewRow({ item, same, ctx }: { item: OverviewItem; same: OverviewItem[]; ctx: RowContext }) {
    if (item.source === 'text') return <TextRowView item={item} ctx={ctx} />;
    if (item.source === 'chat' || item.source === 'picture') return ctx.chat ? <ChatRow item={item} acts={ctx.chat} query={ctx.query} /> : null;
    return <LibraryRowView item={item} same={same} ctx={ctx} />;
}
