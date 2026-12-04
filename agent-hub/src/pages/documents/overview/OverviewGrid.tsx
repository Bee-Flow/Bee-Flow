// The overview as cards: a picture of each document (DocThumbnail, the real first page for a Bee Flow kind; the
// type glyph on the neutral desk otherwise), its name on one line cut in the middle, under it when it changed (a Bee
// Flow kind says what it is first; a file says it with its glyph and extension), and its menu. Rows of the same name
// fold under the newest one, which says "+2" at the end of that line, the whole sentence on hover. The arrow keys move
// between cards.
import { useRef } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { FileKindMark, MiddleName } from '@/components/files/fileParts';
import { rowTarget, useRowKeys } from '@/components/files/rowKeys';
import { fileWhen } from '@/components/chat/sources/fileRowParts';
import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Menu, useRowContextMenu, type MenuItem } from '@/ui/Menu';
import { Pencil, SquareArrowOutUpRight } from 'lucide-react';
import DocThumbnail from '../library/DocThumbnail';
import { kindOfFamily } from './families';
import type { OverviewItem } from './overviewItems';
import type { ListSection } from './OverviewList';
import { menuItemsOf, openLibraryItem, type RowContext } from './OverviewRow';
import { alsoAsLabel, useKindLabel } from './overviewWords';
import { useFileMenu, useRowMenu } from './rowMenu';
import FileTile from './FileTile';
import { libraryFileDownloadUrl } from '@/api/libraryFilesApi';
import { storageFileUrl } from '@/components/chat/sideFile/fileVersions';
import { resolveUrl } from '@/components/chat/MessageItem/messageItemHelpers';

const STRETCH = "block w-full min-w-0 text-left font-medium text-[var(--ui-text)] after:absolute after:inset-0 after:rounded-[var(--ui-radius-lg)] after:content-[''] focus-visible:outline-none focus-visible:after:outline-[length:var(--ui-focus-width)] focus-visible:after:outline-solid focus-visible:after:outline-[color:var(--ui-focus)]";

/** A real file's miniature: a library file's (its newest version looked up near the screen) or a chat file's. */
function FilePicture({ item }: { item: OverviewItem }) {
    const kind = kindOfFamily(item.family);
    if (item.source === 'library') {
        const picture = item.family === 'image' ? libraryFileDownloadUrl(item.row.id) : null;
        return <FileTile name={item.name} kind={kind} libraryId={item.row.id} version={item.row.file?.version ?? item.row.versionId ?? null} pictureSrc={picture} />;
    }
    if (item.source !== 'chat') return null;
    const newest = item.file.versions[0];
    const stored = newest ? newest.key : null;
    const picture = item.family === 'image' && stored ? resolveUrl(storageFileUrl(stored)) : null;
    return <FileTile name={item.name} kind={kind} fileKey={stored} pictureSrc={picture} />;
}

function Picture({ item }: { item: OverviewItem }) {
    if (item.source === 'library' && item.row.docType !== 'file') return <DocThumbnail row={item.row} />;
    if (item.source === 'library' || item.source === 'chat') return <FilePicture item={item} />;
    if (item.source === 'picture') {
        return <span className="flex aspect-[4/3] w-full items-center justify-center bg-[var(--ui-bg-subtle)] p-3"><img src={item.picture.src} alt="" className="max-h-full max-w-full object-contain" /></span>;
    }
    return <span className="flex aspect-[4/3] w-full items-center justify-center bg-[var(--ui-bg-subtle)]"><FileKindMark kind={kindOfFamily(item.family)} inked /></span>;
}

/** What a card says it is: a Bee Flow kind under its plain name; a file (kept or from a chat) or a picture nothing, its glyph and extension say it. */
function kindOf(item: OverviewItem, kindLabel: ReturnType<typeof useKindLabel>): string | null {
    if (item.source === 'library' && item.row.docType !== 'file') return kindLabel(item.row).kind;
    if (item.source === 'text') return kindLabel({ docType: item.hit.docType || '' }).kind;
    return null;
}

/** "+2" after the card's line: the rows of the same name folded under it, said in full on hover and to a screen reader. */
function SameName({ count }: { count: number }) {
    const { t } = useTranslation();
    if (!count) return null;
    const whole = t('documents_overview.row.same_name', '+{count} with the same name', { count });
    return <span className="shrink-0" title={whole} aria-label={whole} data-testid="card-same-name">+{count}</span>;
}

/** A card's menu: a library row's own menu, or for a chat file Open and the one "Edit" (in its chat). */
function cardMenu(item: OverviewItem, ctx: RowContext, menus: { menu: ReturnType<typeof useRowMenu>; fileMenu: ReturnType<typeof useFileMenu> }, open: () => void, t: ReturnType<typeof useTranslation>['t']): MenuItem[] {
    if (item.source === 'library') return menuItemsOf(item, ctx, { ...menus, open: () => ctx.onOpen(item), edit: t('documents_overview.open_in_editor', 'Open in editor'), editInChat: t('documents_overview.edit', 'Edit'), also: (docType) => alsoAsLabel(docType, t) });
    if (item.source === 'text' || !ctx.chat) return [];
    const ask = ctx.chat.onAskBee;
    return [
        { id: 'open', label: t('project_frame.row.open', 'Open'), icon: SquareArrowOutUpRight, onSelect: open },
        { id: 'edit', label: t('documents_overview.edit', 'Edit'), icon: Pencil, onSelect: () => ask(item, null) },
    ];
}

function Card({ item, same, ctx, small }: { item: OverviewItem; same: OverviewItem[]; ctx: RowContext; small: boolean }) {
    const { t, locale } = useTranslation();
    const kindLabel = useKindLabel();
    const menus = { menu: useRowMenu(), fileMenu: useFileMenu() };
    // A small card says only when it changed: what it is shows in its picture and glyph.
    const kind = small ? null : kindOf(item, kindLabel);
    const open = () => {
        if (item.source === 'chat' || item.source === 'picture') ctx.chat?.onOpenFile(item, null);
        else if (item.source === 'library') openLibraryItem(item, ctx);
        else ctx.onOpen(item);
    };
    const items = cardMenu(item, ctx, menus, open, t);
    const pointerMenu = useRowContextMenu(items);
    return (
        <li onContextMenu={pointerMenu.onContextMenu} className="group relative flex min-w-0 flex-col gap-2" data-testid={item.source === 'library' && ctx.testIdOf ? ctx.testIdOf(item) : 'overview-card'}>
            <span className="relative block overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)]">
                <Picture item={item} />
            </span>
            <span className="flex min-w-0 items-start gap-2 px-1">
                <FileKindMark kind={kindOfFamily(item.family)} small inked />
                <span className="flex min-w-0 flex-1 flex-col">
                    <button type="button" {...rowTarget} title={item.name} onClick={open} className={cx(STRETCH, TEXT_SM)}><MiddleName name={item.name} /></button>
                    <span className={cx('flex min-w-0 gap-2 text-[var(--ui-text-muted)]', TEXT_XS)}>
                        <span className="min-w-0 truncate">{[kind, item.source === 'library' && item.row.projectId ? ctx.whereOf?.(item) : null, fileWhen(item.updatedAt ?? undefined, t, locale)].filter(Boolean).join(' · ')}</span>
                        <SameName count={same.length} />
                    </span>
                </span>
                {item.source === 'library' && ctx.trailingOf?.(item)}
                {items.length > 0 && (
                    <span data-row-menu className="relative z-10 shrink-0">
                        <Menu items={items} label={t('documents_overview.row.more', 'More actions for {name}', { name: item.name })} />
                    </span>
                )}
            </span>
            {pointerMenu.menu}
        </li>
    );
}

/** The grid, or the small grid: smaller pictures, more of them in a row. */
export default function OverviewGrid({ sections, ctx, small = false }: { sections: ListSection[]; ctx: RowContext; small?: boolean }) {
    const { t } = useTranslation();
    const rootRef = useRef<HTMLUListElement>(null);
    useRowKeys(rootRef, sections.length > 0);
    return (
        <ul ref={rootRef} aria-label={t('documents_overview.list_label', 'Documents')} data-testid="overview-grid" data-size={small ? 'small' : 'large'}
            className={cx('m-0 grid list-none p-0', small
                ? 'grid-cols-2 gap-x-3 gap-y-4 min-[480px]:grid-cols-3 md:grid-cols-4 xl:grid-cols-6'
                : 'grid-cols-1 gap-x-5 gap-y-6 min-[480px]:grid-cols-2 xl:grid-cols-3')}>
            {sections.flatMap((s) => s.items).map(({ row, same }) => <Card key={row.id} item={row} same={same} ctx={ctx} small={small} />)}
        </ul>
    );
}
