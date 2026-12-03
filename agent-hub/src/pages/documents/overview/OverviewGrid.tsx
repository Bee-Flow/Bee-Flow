// The overview as cards: a picture of each document (DocThumbnail, the real first page for a Bee Flow kind; the
// type glyph on the neutral desk otherwise), its name, its type and when it changed, and its menu. Rows of the
// same name fold under the newest one, which says how many more there are. The arrow keys move between cards.
import { useRef } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { FileKindMark } from '@/components/files/fileParts';
import { rowTarget, useRowKeys } from '@/components/files/rowKeys';
import { fileWhen } from '@/components/chat/sources/fileRowParts';
import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Menu } from '@/ui/Menu';
import DocThumbnail from '../library/DocThumbnail';
import { kindOfFamily } from './families';
import type { OverviewItem } from './overviewItems';
import type { ListSection } from './OverviewList';
import type { RowContext } from './OverviewRow';
import { useKindLabel } from './overviewWords';
import { useRowMenu } from './rowMenu';

const STRETCH = "line-clamp-1 min-w-0 text-left font-medium text-[var(--ui-text)] after:absolute after:inset-0 after:rounded-[var(--ui-radius-lg)] after:content-[''] focus-visible:outline-none focus-visible:after:outline-[length:var(--ui-focus-width)] focus-visible:after:outline-solid focus-visible:after:outline-[color:var(--ui-focus)]";
const NEUTRAL_BADGE = cx('absolute right-2 top-2 rounded-full border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-2 leading-5 text-[var(--ui-text)]', TEXT_XS);

function Picture({ item }: { item: OverviewItem }) {
    if (item.source === 'library') return <DocThumbnail row={item.row} />;
    return <span className="flex aspect-[4/3] w-full items-center justify-center bg-[var(--ui-bg-subtle)]"><FileKindMark kind={kindOfFamily(item.family)} inked /></span>;
}

function Card({ item, same, ctx }: { item: OverviewItem; same: OverviewItem[]; ctx: RowContext }) {
    const { t, locale } = useTranslation();
    const kindLabel = useKindLabel();
    const menu = useRowMenu();
    const kind = kindLabel(item.source === 'library' ? item.row : { docType: item.hit.docType || '' }).kind;
    const items = item.source === 'library' ? menu(item.row, { ...ctx.acts, open: () => ctx.onOpen(item) }, ctx.rights) : [];
    return (
        <li className="group relative flex min-w-0 flex-col gap-2" data-testid="overview-card">
            <span className="relative block overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)]">
                <Picture item={item} />
                {same.length > 0 && <span className={NEUTRAL_BADGE}>{t('documents_overview.row.same_name', '+{count} with the same name', { count: same.length })}</span>}
            </span>
            <span className="flex min-w-0 items-start gap-2 px-1">
                <FileKindMark kind={kindOfFamily(item.family)} small inked />
                <span className="flex min-w-0 flex-1 flex-col">
                    <button type="button" {...rowTarget} title={item.name} onClick={() => ctx.onOpen(item)} className={cx(STRETCH, TEXT_SM)}>{item.name}</button>
                    <span className={cx('truncate text-[var(--ui-text-muted)]', TEXT_XS)}>{[kind, fileWhen(item.updatedAt ?? undefined, t, locale)].filter(Boolean).join(' · ')}</span>
                </span>
                {items.length > 0 && (
                    <span data-row-menu className="relative z-10 shrink-0">
                        <Menu items={items} label={t('documents_overview.row.more', 'More actions for {name}', { name: item.name })} />
                    </span>
                )}
            </span>
        </li>
    );
}

export default function OverviewGrid({ sections, ctx }: { sections: ListSection[]; ctx: RowContext }) {
    const { t } = useTranslation();
    const rootRef = useRef<HTMLUListElement>(null);
    useRowKeys(rootRef, sections.length > 0);
    return (
        <ul ref={rootRef} aria-label={t('documents_overview.list_label', 'Documents')} data-testid="overview-grid"
            className="m-0 grid list-none grid-cols-1 gap-x-5 gap-y-6 p-0 min-[480px]:grid-cols-2 xl:grid-cols-3">
            {sections.flatMap((s) => s.items).map(({ row, same }) => <Card key={row.id} item={row} same={same} ctx={ctx} />)}
        </ul>
    );
}
