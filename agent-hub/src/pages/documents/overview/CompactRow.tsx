// A row of the list while a file is open beside it, in the narrow column: every row the same height, the name on
// one line (cut in the middle so the end and the extension stay in sight; the whole name on hover), under it one
// line that fits ("Word · 3 versions · today 10:13"), the menu at the end. The versions are plain text here: the
// panel steps through them. The row open on the right is the current one: a neutral background, aria-current.
import { useState, type ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { FileKindMark } from '@/components/files/fileParts';
import { rowTarget } from '@/components/files/rowKeys';
import { fileWhen } from '@/components/chat/sources/fileRowParts';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import type { MenuItem } from '@/ui/Menu';
import { useFileMenu, useRowMenu } from './rowMenu';
import { chatRowWords, RowMenu, useChatRowMenu } from './ChatRow';
import type { ChatItem, PictureItem } from './chatItems';
import { kindOfFamily } from './families';
import type { LibraryItem, OverviewItem, TextItem } from './overviewItems';
import { menuItemsOf, openLibraryItem, SameNameList, useWordsOf, type RowContext } from './OverviewRow';
import { useKindLabel } from './overviewWords';

const STRETCH = cx(
    "block w-full min-w-0 text-left font-medium text-[var(--ui-text)] after:absolute after:inset-0 after:rounded-[var(--ui-radius-md)] after:content-['']",
    'focus-visible:outline-none focus-visible:after:outline-[length:var(--ui-focus-width)] focus-visible:after:outline-solid focus-visible:after:outline-[color:var(--ui-focus)]',
    TEXT_SM,
);

/**
 * The name on one line, cut in the middle: the start shortens, the last characters and the extension stay. A space at
 * the cut ends the first part (kept in sight there), so a shortened start runs straight into the end without a gap.
 */
export function MiddleName({ name }: { name: string }) {
    const dot = name.lastIndexOf('.');
    let cut = name.length - Math.min(name.length, dot > 0 ? name.length - dot + 4 : 6);
    while (cut < name.length && /\s/.test(name.charAt(cut))) cut += 1;
    return (
        <span className="flex min-w-0">
            <span className="min-w-0 overflow-hidden text-ellipsis whitespace-pre">{name.slice(0, cut)}</span>
            <span className="shrink-0 whitespace-pre">{name.slice(cut)}</span>
        </span>
    );
}

interface LineProps {
    item: OverviewItem;
    same: OverviewItem[];
    ctx: RowContext;
    testId: string;
    words: Array<string | null | false>;
    open: () => void;
    menu: MenuItem[];
}

function Line({ item, same, ctx, testId, words, open, menu }: LineProps) {
    const { t } = useTranslation();
    const [folded, setFolded] = useState(false);
    const current = ctx.currentId === item.id;
    return (
        <li data-testid={testId} aria-current={current ? 'true' : undefined} data-row-id={item.id}>
            <div className={cx('group relative flex h-14 items-center gap-2.5 rounded-[var(--ui-radius-md)] px-2',
                current ? 'bg-[var(--ui-bg-selected)]' : 'hover:bg-[var(--ui-bg-subtle)]')}>
                <FileKindMark kind={kindOfFamily(item.family)} inked />
                <div className="min-w-0 flex-1">
                    <button type="button" {...rowTarget} title={item.name} onClick={open} className={STRETCH}><MiddleName name={item.name} /></button>
                    <div className={cx('flex min-w-0 items-center gap-2 text-[var(--ui-text-muted)]', TEXT_XS)}>
                        <span className="min-w-0 truncate">{words.filter(Boolean).join(' · ')}</span>
                        {same.length > 0 && (
                            <button type="button" aria-expanded={folded} onClick={() => setFolded((was) => !was)}
                                aria-label={t('documents_overview.row.same_name_of', '{count} more with the name {name}', { count: same.length, name: item.name })}
                                className={cx('relative z-10 shrink-0 rounded-sm underline-offset-2 hover:text-[var(--ui-text)] hover:underline', FOCUS_RING)}>
                                +{same.length}
                            </button>
                        )}
                    </div>
                </div>
                {menu.length > 0 ? <RowMenu name={item.name} items={menu} /> : <span className="size-8 shrink-0" aria-hidden="true" />}
            </div>
            {folded && <div className="mb-1 ml-[2.4rem] mr-1"><SameNameList items={same} ctx={ctx} /></div>}
        </li>
    );
}

/** "3 versions", from two. */
function useVersionsWord() {
    const { t } = useTranslation();
    return (count: number): string | null => (count > 1 ? t('chat_sources.versions', '{count} versions', { count }) : null);
}

function LibraryLine({ item, same, ctx }: { item: LibraryItem; same: OverviewItem[]; ctx: RowContext }) {
    const { t } = useTranslation();
    const words = useWordsOf(ctx)(item);
    const versions = useVersionsWord();
    const menus = { menu: useRowMenu(), fileMenu: useFileMenu() };
    const open = () => openLibraryItem(item, ctx);
    const count = item.row.docType === 'file' ? item.row.file?.version ?? 1 : 1;
    return <Line item={item} same={same} ctx={ctx} testId={ctx.testIdOf?.(item) ?? `library-row-${item.id}`} words={[words.kind, versions(count), words.when]}
        open={open} menu={menuItemsOf(item, ctx, { ...menus, open: () => ctx.onOpen(item), edit: t('documents_overview.open_in_editor', 'Open in editor') })} />;
}

function ChatLine({ item, same, ctx, acts }: { item: ChatItem | PictureItem; same: OverviewItem[]; ctx: RowContext; acts: NonNullable<RowContext['chat']> }) {
    const { t, locale } = useTranslation();
    const words = chatRowWords(item, t, locale);
    const versions = useVersionsWord();
    const menu = useChatRowMenu(item, acts);
    const testId = item.source === 'chat' ? `chat-row-${item.file.id}` : `picture-row-${item.id}`;
    return <Line item={item} same={same} ctx={ctx} testId={testId} words={[words.kind, item.source === 'chat' && versions(item.file.versions.length), words.when]}
        open={() => acts.onOpenFile(item, null)} menu={menu} />;
}

function TextLine({ item, ctx }: { item: TextItem; ctx: RowContext }) {
    const { t, locale } = useTranslation();
    const kindLabel = useKindLabel();
    return <Line item={item} same={[]} ctx={ctx} testId={`library-row-${item.id}`} words={[kindLabel({ docType: item.hit.docType || '' }).kind, fileWhen(item.updatedAt ?? undefined, t, locale)]}
        open={() => ctx.onOpen(item)} menu={[]} />;
}

export default function CompactRow({ item, same, ctx }: { item: OverviewItem; same: OverviewItem[]; ctx: RowContext }): ReactNode {
    if (item.source === 'text') return <TextLine item={item} ctx={ctx} />;
    if (item.source === 'chat' || item.source === 'picture') return ctx.chat ? <ChatLine item={item} same={same} ctx={ctx} acts={ctx.chat} /> : null;
    return <LibraryLine item={item} same={same} ctx={ctx} />;
}
