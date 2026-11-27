// The Templates tab of Documents (FRONTEND-REDESIGN 5.5): a grid of cards,
// each with a small picture of its first page, its name and what it holds,
// in three sections: from the organisation, the reader's own, and the
// built-in ones (Quote, Invoice, Letter, …; choosing one starts a document to
// fill in). "Text blocks" (the reusable sections) are the second part of the
// tab, as a list. Opening an own or shared template opens it for editing.

import { LayoutTemplate } from 'lucide-react';
import type React from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { EmptyState } from '@/ui/EmptyState';
import { Menu } from '@/ui/Menu';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { Skeleton } from '@/ui/Skeleton';
import { useStarters, type LibraryRow, type Starter } from '../documentQueries';
import LibraryList, { useConfirmedActions, useRowActions, useRowMeta, type LibraryListProps } from './LibraryList';

export type TemplatesPart = 'template' | 'section';

/** The first page as a picture: a sheet of paper with its title and lines, or a slide. */
export function PagePreview({ name, deck }: { name: string; deck: boolean }) {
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
            <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 min-[480px]:grid-cols-2 lg:grid-cols-3">{children}</ul>
        </section>
    );
}

/** One own or shared template: the card opens it, its menu holds what its row would. */
function TemplateCard({ row, props, onAsk }: { row: LibraryRow; props: LibraryListProps; onAsk: (row: LibraryRow, what: 'archive' | 'delete') => void }) {
    const { t } = useTranslation();
    const meta = useRowMeta(row, props);
    const actions = useRowActions(row, props, onAsk);
    return (
        <li className="relative" data-testid={`library-row-${row.id}`}>
            <Card title={row.name} description={meta} media={<PagePreview name={row.name} deck={row.docType === 'presentation'} />} onSelect={() => props.onOpen(row)} />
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

function BuiltIn({ locale, busy, onUse }: { locale: string; busy: boolean; onUse: (starter: Starter) => void }) {
    const { t } = useTranslation();
    const starters = useStarters(locale, true);
    if (starters.isPending) return <Skeleton variant="rows" count={2} />;
    const list = starters.data || [];
    if (!list.length) return null;
    return (
        <Section id="doc-templates-builtin" title={t('doc_redesign.templates.builtin', 'Built in')}>
            {list.map((s) => (
                <li key={s.id} data-testid={`documents-builtin-${s.id}`} className={busy ? 'pointer-events-none opacity-60' : undefined}>
                    <Card title={s.name} description={fieldsText(s, t)} media={<PagePreview name={s.name} deck={s.docType === 'presentation'} />} onSelect={() => onUse(s)} />
                </li>
            ))}
        </Section>
    );
}

export interface TemplatesViewProps {
    part: TemplatesPart;
    onPart: (part: TemplatesPart) => void;
    list: LibraryListProps;
    locale: string;
    busy: boolean;
    onUseStarter: (starter: Starter) => void;
}

export default function TemplatesView({ part, onPart, list, locale, busy, onUseStarter }: TemplatesViewProps) {
    const { t } = useTranslation();
    const { ask: onAsk, dialog } = useConfirmedActions(list);
    const mine = list.rows.filter((r) => r.userId === list.currentUserId);
    const organisation = list.rows.filter((r) => r.userId !== list.currentUserId);
    const switcher = (
        <SegmentedControl label={t('doc_redesign.templates.part', 'Templates or text blocks')} value={part} onChange={onPart}
            options={[{ id: 'template', label: t('documents.library.templates', 'Templates') }, { id: 'section', label: t('doc_redesign.text_blocks', 'Text blocks') }]} />
    );
    if (part === 'section') {
        return <div className="flex flex-col gap-4" data-testid="documents-text-blocks">{switcher}<LibraryList {...list} /></div>;
    }
    const loaded = list.status === 'ok';
    return (
        <div className="flex flex-col gap-6" data-testid="documents-templates">
            {switcher}
            {list.status !== 'ok' && <LibraryList {...list} />}
            {loaded && organisation.length > 0 && (
                <Section id="doc-templates-org" title={t('doc_redesign.templates.organisation', 'From your organisation')}>
                    {organisation.map((row) => <TemplateCard key={row.id} row={row} props={list} onAsk={onAsk} />)}
                </Section>
            )}
            {loaded && (mine.length > 0 ? (
                <Section id="doc-templates-mine" title={t('doc_redesign.templates.mine', 'Mine')}>
                    {mine.map((row) => <TemplateCard key={row.id} row={row} props={list} onAsk={onAsk} />)}
                </Section>
            ) : !list.filtered && (
                <EmptyState icon={LayoutTemplate} message={t('doc_redesign.templates.empty', 'A template of your own keeps your layout and fields for the next time.')}
                    action={<Button variant="primary" onClick={list.onCreate}>{t('doc_redesign.templates.new', 'New template')}</Button>} />
            ))}
            {loaded && list.filtered && list.rows.length === 0 && <p className="m-0 text-center text-[var(--ui-text-muted)]">{t('documents.library.no_matches', 'Nothing matches these filters.')}</p>}
            {!list.filtered && <BuiltIn locale={locale} busy={busy} onUse={onUseStarter} />}
            {dialog}
        </div>
    );
}
