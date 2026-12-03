// The templates as the Documents tab's rows (the shared file row): the coloured glyph of what a template makes, its
// name on one line, one quiet line under it, the columns Where and Changed on a wide list, and its menu. The reader's
// own templates carry a box for filing several at once. The built-ins come last, under one quiet heading. A click
// shows the template on the right; the arrow keys move between the rows.

import { useRef } from 'react';
import FileVersionRow from '@/components/files/FileVersionRow';
import { useRowKeys } from '@/components/files/rowKeys';
import useTranslation from '@/hooks/useTranslation';
import { cx, TEXT_XS } from '@/ui/cx';
import { Menu } from '@/ui/Menu';
import type { LibraryListProps } from '../library/LibraryList';
import { kindOfFamily } from '../overview/families';
import { ListHeads } from '../overview/OverviewList';
import { BOX_SLOT, CELL, COLUMNS, MENU_SLOT, UnderName } from '../overview/rowParts';
import type { TemplateMenu } from './templateMenu';
import { FAMILY_OF_OUTPUT, type TemplateItem, type TemplateSection } from './templateOutputs';
import type { TemplateWords } from './templateWords';

/** What the rows and the cards need: their words, their menu, what a click does, the one open on the right. */
export interface TemplateViewContext {
    words: (item: TemplateItem) => TemplateWords;
    menu: TemplateMenu;
    onOpen: (item: TemplateItem) => void;
    /** A template's page as it is shown: its gaps as their labels. */
    page: (item: TemplateItem) => (html: string) => string;
    query: string;
    currentId: string | null;
    list: LibraryListProps;
}

/** The heading over a section: none over the reader's and the organisation's, one quiet line over the built-ins. */
export function SectionTitle({ section }: { section: TemplateSection }) {
    const { t } = useTranslation();
    if (section.id !== 'builtin') return null;
    return <h3 className={cx('m-0 px-2 pb-1 pt-4 font-semibold text-[var(--ui-text)]', TEXT_XS)}>{t('documents_templates.who.standard', 'Standard in Bee Flow')}</h3>;
}

/** The box that ticks one of the reader's own templates for filing; the room of one on the other rows. */
function useSelect(item: TemplateItem, list: LibraryListProps) {
    const { t } = useTranslation();
    if (list.archivedView) return {};
    const row = item.source === 'library' ? item.row : null;
    if (!row || row.managed || row.userId !== list.currentUserId) return { leading: <span className={BOX_SLOT} aria-hidden="true" /> };
    const ids = list.selection;
    return {
        selecting: ids.length > 0,
        select: (
            <input type="checkbox" checked={ids.includes(row.id)} aria-label={t('documents.library.select', 'Select {name}', { name: row.name })} className="relative z-10 shrink-0"
                onChange={(e) => list.onSelect(e.target.checked ? [...ids, row.id] : ids.filter((x) => x !== row.id))} />
        ),
    };
}

function Row({ item, ctx }: { item: TemplateItem; ctx: TemplateViewContext }) {
    const { t } = useTranslation();
    const words = ctx.words(item);
    const menu = ctx.menu(item, { withMake: true });
    const select = useSelect(item, ctx.list);
    return (
        <FileVersionRow id={item.id} name={item.name} kind={kindOfFamily(FAMILY_OF_OUTPUT[item.output])} inked calm badgeUnderName versions={[]} query={ctx.query}
            testId={`template-row-${item.id}`} selected={ctx.currentId === item.id} onOpen={() => ctx.onOpen(item)} {...select}
            origin={<UnderName narrow={words.narrow} wide={words.wide} />}
            trailing={(
                <>
                    <span className={COLUMNS}>
                        <span className={CELL}>{words.where}</span>
                        <span className={CELL}>{words.when}</span>
                    </span>
                    {menu.length > 0 ? (
                        <span data-row-menu className="relative z-10 shrink-0">
                            <Menu items={menu} label={t('documents_templates.actions', 'More actions for {name}', { name: item.name })} />
                        </span>
                    ) : <span className={MENU_SLOT} aria-hidden="true" />}
                </>
            )} />
    );
}

export default function TemplateList({ sections, ctx }: { sections: TemplateSection[]; ctx: TemplateViewContext }) {
    const { t } = useTranslation();
    const rootRef = useRef<HTMLDivElement>(null);
    useRowKeys(rootRef, sections.length > 0);
    return (
        <div ref={rootRef} className="@container min-w-0" data-testid="templates-list">
            <ListHeads boxes={!ctx.list.archivedView} />
            <ul className="m-0 list-none p-0" aria-label={t('documents.library.templates', 'Templates')}>
                {sections.map((section) => (
                    <li key={section.id} className="m-0 list-none p-0">
                        <SectionTitle section={section} />
                        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
                            {section.items.map((item) => <Row key={item.id} item={item} ctx={ctx} />)}
                        </ul>
                    </li>
                ))}
            </ul>
        </div>
    );
}
