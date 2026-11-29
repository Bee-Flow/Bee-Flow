// The Templates tab of Documents (FRONTEND-REDESIGN 5.5): a grid of cards,
// each with a small picture of its first page (the real one for an own or shared template, DocThumbnail), its name and what it holds,
// in three sections: from the organisation, the reader's own, and the
// built-in ones (Quote, Invoice, Letter, …; choosing one starts a document to
// fill in). "Text blocks" (the reusable sections) are a tab of their own,
// shown here as a list (TemplatesView part="section"). Opening an own or shared template opens it for editing.
// The templates the reader owns carry a box for filing several at once (the
// page's bulk bar, as on the documents list). While the filter field narrows
// the list, the built-ins are matched on their name too; under any other
// filter (category, home, kind, folder) they are left out, since they have none.

import { LayoutTemplate } from 'lucide-react';
import type React from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Card } from '@/ui/Card';
import { Menu } from '@/ui/Menu';
import { Button } from '@/ui/Button';
import { Skeleton } from '@/ui/Skeleton';
import { useStarters, type LibraryRow, type Starter } from '../documentQueries';
import DocThumbnail from './DocThumbnail';
import LibraryList, { CategoryChips, useConfirmedActions, useRowActions, useRowMeta, type LibraryListProps } from './LibraryList';

export type TemplatesPart = 'template' | 'section';

/** The first page as a picture: a sheet of paper with its title and lines, or a slide. */
function PagePreview({ name, deck }: { name: string; deck: boolean }) {
    return (
        <span aria-hidden="true" className="flex aspect-[4/3] w-full items-center justify-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)]" data-testid="template-preview">
            {deck ? (
                <span className="flex aspect-video w-3/4 flex-col justify-center gap-1.5 rounded-[3px] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] px-3">
                    <span className="truncate text-[10px] font-semibold text-[var(--ui-text)]">{name}</span>
                    <span className="h-1 w-1/2 rounded-full bg-[var(--ui-border-strong)]" />
                </span>
            ) : (
                <span className="flex h-[86%] aspect-[1/1.32] flex-col gap-1 rounded-[3px] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] px-2.5 py-2">
                    <span className="truncate text-[9px] font-semibold text-[var(--ui-text)]">{name}</span>
                    <span className="mb-1 h-px w-full bg-[var(--ui-text)]" />
                    {[100, 85, 92, 60, 100, 75].map((w, i) => <span key={i} className={`h-1 rounded-full bg-[var(--ui-border)] ${w === 100 ? 'w-full' : w > 80 ? 'w-11/12' : w > 70 ? 'w-3/4' : 'w-3/5'}`} />)}
                </span>
            )}
        </span>
    );
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
    return (
        <section aria-labelledby={id} className="flex flex-col gap-3">
            <h2 id={id} className="m-0 text-[length:var(--ui-text-sm)] font-semibold text-[var(--ui-text-muted)]">{title}</h2>
            <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 min-[480px]:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">{children}</ul>
        </section>
    );
}

/** One own or shared template: the card opens it, its menu holds what its row would, its box selects it for filing. */
function TemplateCard({ row, props, onAsk }: { row: LibraryRow; props: LibraryListProps; onAsk: (row: LibraryRow, what: 'archive' | 'delete') => void }) {
    const { t } = useTranslation();
    const meta = useRowMeta(row, props);
    const actions = useRowActions(row, props, onAsk);
    const selected = props.selection.includes(row.id);
    const selectable = !props.archivedView && !row.managed && row.userId === props.currentUserId;
    return (
        <li className="group/card relative" data-testid={`library-row-${row.id}`}>
            <Card title={row.name} description={meta} selected={selected} media={<span className="block overflow-hidden rounded-[var(--ui-radius-md)]"><DocThumbnail row={row} /></span>} onSelect={() => props.onOpen(row)}
                footer={row.categories?.length ? <CategoryChips categories={row.categories} /> : undefined} />
            {selectable && (
                // The box shows on hover, and stays while anything is selected.
                <input type="checkbox" checked={selected} aria-label={t('documents.library.select', 'Select {name}', { name: row.name })}
                    className={`absolute left-3 top-3 h-4 w-4 ${props.selection.length ? '' : 'opacity-0 focus:opacity-100 group-hover/card:opacity-100 pointer-coarse:opacity-100'}`}
                    onChange={(e) => props.onSelect(e.target.checked ? [...props.selection, row.id] : props.selection.filter((x) => x !== row.id))} />
            )}
            {actions.length > 0 && (
                <span className="absolute right-2 top-2">
                    <Menu items={actions} label={t('doc_redesign.row.actions', 'Actions for {name}', { name: row.name })} />
                </span>
            )}
        </li>
    );
}

/** "5 fields" on a built-in template; nothing for one without fields. */
function fieldsText(starter: Starter, t: ReturnType<typeof useTranslation>['t']): string | undefined {
    const count = starter.settings?.contract?.parameters?.length || 0;
    if (!count) return undefined;
    return count === 1 ? t('doc_redesign.templates.fields_one', '1 field') : t('doc_redesign.templates.fields', '{count} fields', { count });
}

/** The built-in templates whose name holds the filter field's text (all of them for no text). */
function matchStarters(starters: Starter[], query: string): Starter[] {
    const q = query.trim().toLocaleLowerCase();
    return q ? starters.filter((s) => s.name.toLocaleLowerCase().includes(q)) : starters;
}

function BuiltIn({ starters, busy, onUse }: { starters: { isPending: boolean; list: Starter[] }; busy: boolean; onUse: (starter: Starter) => void }) {
    const { t } = useTranslation();
    if (starters.isPending) return <Skeleton variant="rows" count={2} />;
    const list = starters.list;
    if (!list.length) return null;
    return (
        <Section id="doc-templates-builtin" title={t('doc_redesign.templates.builtin', 'Built in')}>
            {list.map((s) => (
                <li key={s.id} data-testid={`documents-builtin-${s.id}`} className={busy ? 'pointer-events-none opacity-60' : undefined}>
                    <Card title={s.name} description={fieldsText(s, t)} media={<PagePreview name={s.name} deck={s.docType === 'presentation'} />} onSelect={() => onUse(s)}
                        // Part of the card's own button (a button in a button is invalid): it shows what a click does.
                        footer={<span className="inline-flex h-[var(--ui-height-control-sm)] items-center rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] px-3 text-[length:var(--ui-text-sm)] font-medium text-[var(--ui-text)]" data-testid={`documents-builtin-use-${s.id}`}>{t('doc_redesign.templates.use', 'Use')}</span>} />
                </li>
            ))}
        </Section>
    );
}

export interface TemplatesViewProps {
    part: TemplatesPart;
    list: LibraryListProps;
    locale: string;
    busy: boolean;
    onUseStarter: (starter: Starter) => void;
    /** The text the built-ins are matched on; null hides them (another filter is set). */
    builtInQuery?: string | null;
    /** Text blocks as cards with a picture, or rows (the reader's choice, as on the documents). */
    layout?: 'grid' | 'list';
}

/** The organisation's templates and the reader's own, as card sections (or the invitation to make one). */
function TemplateSections({ list, onAsk, builtIn }: { list: LibraryListProps; onAsk: (row: LibraryRow, what: 'archive' | 'delete') => void; builtIn: React.ReactNode }) {
    const { t } = useTranslation();
    const mine = list.rows.filter((r) => r.userId === list.currentUserId);
    const organisation = list.rows.filter((r) => r.userId !== list.currentUserId);
    return (
        <>
            {organisation.length > 0 && (
                <Section id="doc-templates-org" title={t('doc_redesign.templates.organisation', 'From your organisation')}>
                    {organisation.map((row) => <TemplateCard key={row.id} row={row} props={list} onAsk={onAsk} />)}
                </Section>
            )}
            {builtIn}
            {mine.length > 0 ? (
                <Section id="doc-templates-mine" title={t('doc_redesign.templates.mine', 'Mine')}>
                    {mine.map((row) => <TemplateCard key={row.id} row={row} props={list} onAsk={onAsk} />)}
                </Section>
            ) : !list.filtered && (
                // One quiet line under the gallery: "New template" is in the page header, the built-ins stay in view.
                <p className="m-0 flex items-center gap-2 text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)]" data-testid="templates-own-hint">
                    <LayoutTemplate size={16} aria-hidden="true" />
                    {t('doc_redesign.templates.empty', 'A template of your own keeps your layout and fields for the next time.')}
                    <Button size="sm" onClick={list.onCreate} data-testid="templates-own-new">{t('doc_redesign.templates.new', 'New template')}</Button>
                </p>
            )}
        </>
    );
}

export default function TemplatesView({ part, list, locale, busy, onUseStarter, builtInQuery = '', layout = 'grid' }: TemplatesViewProps) {
    const { t } = useTranslation();
    const { ask: onAsk, dialog } = useConfirmedActions(list);
    const showBuiltIn = part === 'template' && builtInQuery !== null;
    const starters = useStarters(locale, showBuiltIn);
    const builtIns = { isPending: starters.isPending, list: matchStarters(starters.data || [], builtInQuery || '') };
    if (part === 'section') {
        return <div className="flex flex-col gap-4" data-testid="documents-text-blocks"><LibraryList {...list} view="section" layout={layout} /></div>;
    }
    const loaded = list.status === 'ok';
    const nothing = loaded && list.filtered && list.rows.length === 0 && !(showBuiltIn && builtIns.list.length);
    return (
        <div className="flex flex-col gap-6" data-testid="documents-templates">
            {loaded
                ? <TemplateSections list={list} onAsk={onAsk} builtIn={showBuiltIn ? <BuiltIn starters={builtIns} busy={busy} onUse={onUseStarter} /> : null} />
                : <><LibraryList {...list} />{showBuiltIn && <BuiltIn starters={builtIns} busy={busy} onUse={onUseStarter} />}</>}
            {nothing && <p className="m-0 text-center text-[var(--ui-text-muted)]">{t('documents.library.no_matches', 'Nothing matches these filters.')}</p>}
            {dialog}
        </div>
    );
}
