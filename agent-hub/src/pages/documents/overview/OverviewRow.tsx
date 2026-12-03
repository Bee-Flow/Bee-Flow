// One row of the Documents overview, on the shared file row (components/files/FileVersionRow): the type glyph in
// its colour, the name, under it where it came from, then the columns Type, Where and Changed on a wide list (on a
// narrow one they become the line under the name: "Word · today 10:42") and the row's menu. Rows with the same name
// fold under the newest one ("+2 with the same name"); a document found by its text shows the matching snippet.
import type { ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import FileVersionRow from '@/components/files/FileVersionRow';
import { NameMatch } from '@/components/files/fileParts';
import { fileWhen } from '@/components/chat/sources/fileRowParts';
import { cx, FOCUS_RING, TEXT_XS } from '@/ui/cx';
import { Menu } from '@/ui/Menu';
import type { LibraryRow, People } from '../documentQueries';
import type { DocumentActs, DocumentRights } from '../library/documentMenu';
import { kindOfFamily } from './families';
import type { LibraryItem, OverviewItem, TextItem } from './overviewItems';
import { useKindLabel, useOriginLabel, useWhereLabel } from './overviewWords';
import { useRowMenu } from './rowMenu';

export interface RowContext {
    me: string | null;
    people: People;
    query: string;
    acts: DocumentActs<LibraryRow>;
    rights: Omit<DocumentRights, 'busy'>;
    onOpen: (item: OverviewItem) => void;
    /** The rows ticked for filing several at once (the rows the reader owns). */
    selection?: { ids: readonly string[]; set: (ids: string[]) => void };
}

/** The columns on a wide list; the list is a size container (OverviewList). */
export const COLUMNS = 'hidden shrink-0 grid-cols-[140px_170px_120px] items-center gap-3 @[720px]:grid';
const CELL = cx('min-w-0 truncate text-[var(--ui-text-muted)]', TEXT_XS);
const QUIET = cx('flex min-w-0 items-center gap-1 truncate text-[var(--ui-text-muted)]', TEXT_XS);

function TypeCell({ kind, detail }: { kind: string; detail: string | null }) {
    return (
        <span className={cx(CELL, 'flex flex-col leading-tight')}>
            <span className="truncate text-[var(--ui-text)]">{kind}</span>
            {detail && <span className="truncate">{detail}</span>}
        </span>
    );
}

/** On a narrow list: the type and when, in the line under the name; on a wide one: where it came from. */
function UnderName({ narrow, wide }: { narrow: string; wide: ReactNode }) {
    return (
        <div className={QUIET}>
            <span className="truncate @[720px]:hidden">{narrow}</span>
            <span className="hidden min-w-0 truncate @[720px]:inline">{wide}</span>
        </div>
    );
}

/** The other rows of the same name: each its own document, opened on its own. */
function SameNameList({ items, ctx }: { items: OverviewItem[]; ctx: RowContext }) {
    const { t, locale } = useTranslation();
    const origin = useOriginLabel(ctx.me, ctx.people);
    return (
        <ul className="m-0 flex list-none flex-col border-l border-[var(--ui-border)] p-0 pl-3" data-testid="same-name-rows">
            {items.map((item) => (
                <li key={item.id}>
                    <button type="button" onClick={() => ctx.onOpen(item)}
                        className={cx('flex min-h-9 w-full min-w-0 items-center gap-2 rounded-[var(--ui-radius-sm)] px-2 text-left hover:bg-[var(--ui-bg-subtle)] pointer-coarse:min-h-[var(--ui-height-control-touch)]', TEXT_XS, FOCUS_RING)}>
                        <span className="min-w-0 truncate font-medium text-[var(--ui-text)]">{item.name}</span>
                        <span className="shrink-0 text-[var(--ui-text-muted)]">
                            {[item.source === 'library' ? origin(item.row) : null, fileWhen(item.updatedAt ?? undefined, t, locale)].filter(Boolean).join(' · ')}
                        </span>
                    </button>
                </li>
            ))}
        </ul>
    );
}

function RowMenu({ item, ctx }: { item: LibraryItem; ctx: RowContext }) {
    const { t } = useTranslation();
    const menu = useRowMenu();
    const items = menu(item.row, { ...ctx.acts, open: () => ctx.onOpen(item) }, ctx.rights);
    if (!items.length) return <span className="size-8 shrink-0" aria-hidden="true" />;
    return (
        <span data-row-menu className="relative z-10 shrink-0">
            <Menu items={items} label={t('documents_overview.row.more', 'More actions for {name}', { name: item.name })} />
        </span>
    );
}

/** The box that ticks a row for filing: on rows the reader owns, shown on hover and while anything is ticked. */
function SelectBox({ item, ctx }: { item: LibraryItem; ctx: RowContext }) {
    const { t } = useTranslation();
    const sel = ctx.selection;
    const row = item.row;
    // The rows without a box keep its room, so every name starts at the same place.
    if (!sel || ctx.rights.archived || row.managed || row.userId !== ctx.me) return sel && !ctx.rights.archived ? <span className="w-[13px] shrink-0" aria-hidden="true" /> : null;
    const ticked = sel.ids.includes(row.id);
    return (
        <input type="checkbox" checked={ticked} aria-label={t('documents.library.select', 'Select {name}', { name: row.name })}
            className={cx('relative z-10 shrink-0', sel.ids.length ? '' : 'opacity-0 focus:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100')}
            onChange={(e) => sel.set(e.target.checked ? [...sel.ids, row.id] : sel.ids.filter((x) => x !== row.id))} />
    );
}

function LibraryRowView({ item, same, ctx }: { item: LibraryItem; same: OverviewItem[]; ctx: RowContext }) {
    const { t, locale } = useTranslation();
    const kindLabel = useKindLabel();
    const where = useWhereLabel(ctx.me);
    const origin = useOriginLabel(ctx.me, ctx.people);
    const { kind, detail } = kindLabel(item.row);
    const when = fileWhen(item.updatedAt ?? undefined, t, locale);
    const fold = same.length ? {
        label: t('documents_overview.row.same_name', '+{count} with the same name', { count: same.length }),
        ariaLabel: t('documents_overview.row.same_name_of', '{count} more with the name {name}', { count: same.length, name: item.name }),
        content: <SameNameList items={same} ctx={ctx} />,
    } : null;
    return (
        <FileVersionRow id={item.id} name={item.name} kind={kindOfFamily(item.family)} inked badgeUnderName fold={fold} query={ctx.query}
            versions={[]} onOpen={() => ctx.onOpen(item)} testId={`library-row-${item.id}`} leading={<SelectBox item={item} ctx={ctx} />}
            selected={ctx.selection?.ids.includes(item.id)}
            origin={<UnderName narrow={[kind, when].filter(Boolean).join(' · ')} wide={origin(item.row)} />}
            trailing={(
                <>
                    <span className={COLUMNS}>
                        <TypeCell kind={kind} detail={detail} />
                        <span className={CELL}>{where(item.row)}</span>
                        <span className={CELL}>{when}</span>
                    </span>
                    <RowMenu item={item} ctx={ctx} />
                </>
            )} />
    );
}

function TextRowView({ item, ctx }: { item: TextItem; ctx: RowContext }) {
    const { t, locale } = useTranslation();
    const kindLabel = useKindLabel();
    const { kind, detail } = kindLabel({ docType: item.hit.docType || '' });
    const when = fileWhen(item.updatedAt ?? undefined, t, locale);
    return (
        <FileVersionRow id={item.id} name={item.name} kind={kindOfFamily(item.family)} inked badgeUnderName versions={[]} onOpen={() => ctx.onOpen(item)} testId={`library-row-${item.id}`}
            origin={<div className={QUIET} data-testid="snippet-match"><span className="truncate"><NameMatch name={item.hit.snippet || ''} query={ctx.query} /></span></div>}
            trailing={(
                <>
                    <span className={COLUMNS}>
                        <TypeCell kind={kind} detail={detail} />
                        <span className={CELL}>{item.hit.projectId ? t('documents_overview.where.project', 'In a project') : ''}</span>
                        <span className={CELL}>{when}</span>
                    </span>
                    <span className="size-8 shrink-0" aria-hidden="true" />
                </>
            )} />
    );
}

export default function OverviewRow({ item, same, ctx }: { item: OverviewItem; same: OverviewItem[]; ctx: RowContext }) {
    if (item.source === 'text') return <TextRowView item={item} ctx={ctx} />;
    return <LibraryRowView item={item} same={same} ctx={ctx} />;
}
