import { useEffect, useEffectEvent, useRef } from 'react';
import { canDisplay, dashboardFields } from '@shared/appDefinition/dashboard.mjs';
import type { DashboardSource } from '../../creation/dashboardModel';
import { ArrowDownToLine, ArrowRight, ArrowUpFromLine, Cable, ChartNoAxesCombined, Database, Link2, Monitor, Network, Rows3, Table2, Workflow, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { StatusPill } from '@/ui/StatusPill';
import type { TableColumn } from '../../inspector/aiFieldMatching';
import type { DesignerTarget } from '../../tables/TablesManager';
import ScreenBrief from '../../creation/ScreenBrief';
import { FieldIcon } from '../../tables/FieldIcon';
import { fieldTypeWord } from '../../tables/fieldTypeWords';
import type { CardKind, CardStatus, TableCard, TablesMap } from './tablesMapModel';

export const KIND_ICON: Record<CardKind, LucideIcon> = { app: Table2, source: Cable, raw: Database, model: Workflow };
export function kindText(kind: CardKind, t: TranslateFn): string {
    if (kind === 'source') return t('studio_table.map.kind.source', 'Source');
    if (kind === 'raw') return t('studio_table.map.kind.raw', 'Loaded data');
    if (kind === 'model') return t('studio_table.map.kind.model', 'Model table');
    return t('studio_table.map.kind.app', 'Table of the app');
}

type Pill = Parameters<typeof StatusPill>[0]['status'];
const PILL: Record<CardStatus, [Pill, string, string]> = {
    fresh: ['done', 'studio_table.map.status.fresh', 'Fresh'],
    refreshing: ['running', 'studio_table.map.status.refreshing', 'Refreshing'],
    waiting: ['waiting', 'studio_table.map.status.waiting', 'Waiting for you'],
    failed: ['failed', 'studio_table.map.status.failed', 'Failed'],
    warning: ['waiting', 'studio_workspace.runWarning', 'With warnings'],
    behind: ['paused', 'studio_table.map.status.behind', 'Behind'],
    empty: ['draft', 'studio_table.map.status.empty', 'Not filled yet'],
};

export function CardStatusLabel({ card, onActivity }: { card: TableCard; onActivity?: (id: string) => void }) {
    const { t } = useTranslation();
    if (!card.status) return null;
    const [status, key, label] = PILL[card.status];
    const pill = <StatusPill status={status} label={t(key, label)} />;
    if (!onActivity || card.kind === 'app') return pill;
    const title = t('studio_activity.card_link', 'Activity of {name}', { name: card.name });
    return <button type="button" className="studio-card-status" onClick={() => onActivity(card.id)} data-testid="card-status" title={title} aria-label={title}>{pill}</button>;
}

export function FieldLine({ field }: { field: TableColumn }) {
    const { t } = useTranslation();
    return (
        <span className="studio-field-line">
            <FieldIcon type={field.type} size={13} />
            <span className="truncate" title={field.name || field.key}>{field.name || field.key}</span>
            <span>{fieldTypeWord(t, field.type)}</span>
        </span>
    );
}

export interface SelectionActions {
    onOpen: (card: TableCard) => void;
    onDesigner: (id: string | null, target?: DesignerTarget) => void;
    onCreate?: (id: string) => void;
    onEdit?: () => void;
    onDashboard?: (source: DashboardSource) => void;
}

function QuickActions({ card, actions }: { card: TableCard; actions: SelectionActions }) {
    const { t } = useTranslation();
    if (card.kind === 'app') return (
        <div className="flex flex-wrap gap-2">
            {!card.linked ? <Button icon={Rows3} size="sm" onClick={() => actions.onDesigner(card.id, 'rows')}>{t('studio_workspace.rows', 'View rows')}</Button> : null}
            <Button icon={Table2} size="sm" onClick={() => actions.onOpen(card)}>{t('studio_workspace.edit_fields', 'Edit fields')}</Button>
            <Button icon={Network} size="sm" onClick={() => actions.onDesigner(card.id, 'relations')}>{t('studio_workspace.edit_links', 'Edit relationships')}</Button>
        </div>
    );
    return (
        <div className="flex flex-wrap gap-2">
            {card.kind === 'raw' && actions.onCreate ? <Button size="sm" icon={Workflow} onClick={() => actions.onCreate?.(card.id)}>{t('studio_workspace.transform', 'Transform')}</Button> : null}
            <Button size="sm" icon={KIND_ICON[card.kind]} onClick={() => actions.onOpen(card)}>
                {card.kind === 'model' ? t('studio_workspace.edit_steps', 'Edit steps') : t('studio_workspace.view_source', 'View source')}
            </Button>
        </div>
    );
}

interface DetailsProps {
    map: TablesMap; card: TableCard; actions: SelectionActions; select: (id: string) => void; close: () => void;
}

function Connections({ map, card, select }: Pick<DetailsProps, 'map' | 'card' | 'select'>) {
    const { t } = useTranslation();
    const links = map.lines.filter((l) => l.from === card.id || l.to === card.id);
    if (!links.length) return null;
    return (
        <section>
            <h4>{t('studio_workspace.related', 'Related tables and sources')}</h4>
            {links.map((l) => {
                const fromHere = l.from === card.id;
                const other = map.cards.find((c) => c.id === (fromHere ? l.to : l.from));
                if (!other) return null;
                const Icon = l.kind === 'links' ? Link2 : fromHere ? ArrowUpFromLine : ArrowDownToLine;
                const field = (fromHere ? card : other).fields?.find((f) => f.key === l.field);
                const direction = fromHere ? t('studio_workspace.feeds', 'Feeds') : t('studio_workspace.from', 'Input');
                return (
                    <button className="studio-related" type="button" key={JSON.stringify(l)} onClick={() => select(other.id)}>
                        <Icon size={14} aria-hidden />
                        <span><strong>{other.name}</strong><small>{l.kind === 'links' ? field?.name || l.field : direction}</small></span>
                        <ArrowRight size={14} aria-hidden />
                    </button>
                );
            })}
        </section>
    );
}

function ScreenActions({ card, actions, map }: Pick<DetailsProps, 'card' | 'actions' | 'map'>) {
    const { t } = useTranslation();
    const fields = card.fields;
    if (!actions.onEdit || !fields?.length || (card.kind !== 'app' && card.kind !== 'model')) return null;
    return (
        <div className="flex flex-wrap gap-2">
            {actions.onDashboard && fields.some(canDisplay) && <Button icon={ChartNoAxesCombined} size="sm"
                onClick={() => actions.onDashboard?.({ id: card.id, name: card.name,
                    fields: dashboardFields(fields, card.linked ? [] : map.cards.filter((c) => !c.linked && (c.kind === 'app' || c.kind === 'model'))) })}>
                {t('studio_workspace.dashboard_make', 'Create dashboard')}
            </Button>}
            <ScreenBrief key={card.id} source={{ id: card.id, name: card.name, kind: card.kind, linked: card.linked, aiLookupEligible: card.aiLookupEligible }} onEdit={actions.onEdit} />
        </div>
    );
}

export default function TableDetails({ map, card, actions, select, close }: DetailsProps) {
    const { t } = useTranslation();
    const Icon = KIND_ICON[card.kind];
    const panel = useRef<HTMLElement>(null);
    const onEscape = useEffectEvent(close);
    useEffect(() => {
        const el = panel.current;
        // Scope Escape to the panel itself. A dialog opened from it handles its own keyboard.
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || e.defaultPrevented) return;
            e.stopPropagation();
            onEscape();
        };
        el?.addEventListener('keydown', onKey);
        return () => el?.removeEventListener('keydown', onKey);
    }, []);
    return (
        <aside ref={panel} className="studio-table-details" data-layer={card.kind} aria-label={t('studio_workspace.details', 'Table details')}>
            <div className="flex items-start gap-2">
                <span className="studio-data-glyph"><Icon size={18} aria-hidden /></span>
                <div className="min-w-0 flex-1">
                    <h3 tabIndex={-1}>{card.name}</h3>
                    <p className="text-xs text-[var(--text-secondary)]">{kindText(card.kind, t)}</p>
                </div>
                <button className="studio-plain-icon" type="button" onClick={close} aria-label={t('studio_workspace.close_details', 'Hide details')}><X size={16} aria-hidden /></button>
            </div>
            <ScreenActions card={card} actions={actions} map={map} />
            <QuickActions card={card} actions={actions} />
            {card.fields?.length ? <section>
                <h4>{t('studio_workspace.columns', '{n} columns', { n: card.fields.length })}</h4>
                {card.fields.map((field) => <FieldLine key={field.key} field={field} />)}
            </section> : null}
            <Connections map={map} card={card} select={select} />
            {card.screens?.length ? <section>
                <h4>{t('studio_workspace.used', 'Used on these screens')}</h4>
                {card.screens.map((name, i) => <p key={i} className="flex items-center gap-2 text-sm"><Monitor size={14} aria-hidden />{name}</p>)}
            </section> : null}
        </aside>
    );
}
