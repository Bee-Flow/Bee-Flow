// The overview's list: the column headings on a wide list, then the rows, grouped by when they changed while the
// list is sorted by date (Today, This week, Earlier) or by where the search found them (In the name, In the text).
// Rows of the same name are folded under the newest. The arrow keys move between the rows (Home and End to the
// ends), Enter opens, ArrowRight and ArrowLeft unfold and fold a row's versions.
import { useRef, type ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { useRowKeys } from '@/components/files/rowKeys';
import { cx, TEXT_XS } from '@/ui/cx';
import { byTimeGroup, foldSameName, type Folded } from './rowGroups';
import type { OverviewItem } from './overviewItems';
import OverviewRow, { type RowContext } from './OverviewRow';
import CompactRow from './CompactRow';
import { DOWNLOAD_SLOT } from '@/components/files/FileVersionRow';
import { BOX_SLOT, COLUMNS, MENU_SLOT } from './rowParts';
import { groupLabel } from './overviewWords';

export interface ListSection { id: string; title: string | null; items: Array<Folded<OverviewItem>> }

/** The column headings of a wide list (also over the skeleton while the list loads). */
export function ListHeads({ boxes }: { boxes: boolean }) {
    const { t } = useTranslation();
    return (
        <div className={cx('hidden items-center gap-2.5 border-b border-[var(--ui-border)] px-2 pb-2 text-[var(--ui-text-muted)] @[720px]:flex', TEXT_XS)} aria-hidden="true" data-testid="overview-columns">
            {boxes && <span className={BOX_SLOT} />}
            <span className="w-7 shrink-0" />
            <span className="min-w-0 flex-1">{t('documents_overview.column.name', 'Name')}</span>
            <span className={cx(DOWNLOAD_SLOT, 'h-auto pointer-coarse:h-auto')} />
            <span className={COLUMNS}>
                <span>{t('documents_overview.column.type', 'Type')}</span>
                <span>{t('documents_overview.column.where', 'Where')}</span>
                <span>{t('documents_overview.column.changed', 'Changed')}</span>
            </span>
            <span className={cx(MENU_SLOT, 'h-auto pointer-coarse:h-auto')} />
        </div>
    );
}

function Section({ title, children }: { title: string | null; children: ReactNode }) {
    return (
        <li className="m-0 list-none p-0">
            {title && <h3 className={cx('m-0 px-2 pb-1 pt-4 font-semibold text-[var(--ui-text)]', TEXT_XS)}>{title}</h3>}
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0">{children}</ul>
        </li>
    );
}

/** Rows of the same name folded under the newest; with `byTime` in the time groups, else one section. */
export function sectionsOf(items: readonly OverviewItem[], byTime: boolean, t: ReturnType<typeof useTranslation>['t'], now = new Date()): ListSection[] {
    const folded = foldSameName(items);
    if (!byTime) return folded.length ? [{ id: 'all', title: null, items: folded }] : [];
    const heads = new Map(folded.map((f) => [f.row, f]));
    return byTimeGroup(folded.map((f) => f.row), now).map(({ group, rows }) => ({ id: group, title: groupLabel(group, t), items: rows.map((r) => heads.get(r) as Folded<OverviewItem>) }));
}

export default function OverviewList({ sections, ctx, busy = false }: { sections: ListSection[]; ctx: RowContext; busy?: boolean }) {
    const { t } = useTranslation();
    const rootRef = useRef<HTMLDivElement>(null);
    useRowKeys(rootRef, sections.length > 0);
    // One section on its own needs no heading.
    const titled = sections.length > 1 || sections.some((s) => s.id === 'name' || s.id === 'text');
    return (
        <div ref={rootRef} className="@container min-w-0" data-testid="overview-list">
            {!ctx.compact && <ListHeads boxes={!!ctx.selection && !ctx.rights.archived} />}
            <ul className={cx('m-0 list-none p-0 transition-opacity', busy && 'opacity-60')} aria-busy={busy || undefined} aria-label={t('documents_overview.list_label', 'Documents')}>
                {sections.map((section) => (
                    <Section key={section.id} title={titled ? section.title : null}>
                        {section.items.map(({ row, same }) => (ctx.compact
                            ? <CompactRow key={row.id} item={row} same={same} ctx={ctx} />
                            : <OverviewRow key={row.id} item={row} same={same} ctx={ctx} />))}
                    </Section>
                ))}
            </ul>
        </div>
    );
}
