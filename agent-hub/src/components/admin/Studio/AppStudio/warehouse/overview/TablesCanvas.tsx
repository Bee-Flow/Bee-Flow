import { kindText as sourceType, scheduleText, strategyText } from '../sourcesModel';
import './modelCanvas.css';
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Maximize, Minus, PanelRight, Plus } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn as T } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import TableDetails, { CardStatusLabel, FieldLine, KIND_ICON, kindText, type SelectionActions } from './TableDetails';
import { CARD, edgePoint } from './tablesMapModel';
import type { CardLine, Placed, TableCard, TablesMap } from './tablesMapModel';
import { useMapViewport } from './useMapViewport';

interface CanvasProps extends SelectionActions {
    map: TablesMap;
    search: string;
    onReset: () => void;
    onActivity?: (tableId: string) => void;
}

interface CardProps {
    card: TableCard; at: Placed; active: boolean; select: (id: string) => void;
    onOpen: CanvasProps['onOpen']; onActivity: CanvasProps['onActivity'];
}

function LoadDetails({ load, t }: { load: TableCard['load']; t: T }) {
    if (!load) return <span>{t('studio_workspace.source_hint', 'Open connection and load history')}</span>;
    return <span className="flex flex-col gap-1">
        <strong className="block truncate text-[var(--ui-text)]">{sourceType(load.kind, t)}</strong>
        <span className="block truncate">{strategyText(load.strategy, t)}</span>
        <span className="block truncate">{scheduleText(load, t)}</span>
    </span>;
}

function Card({ card, at, active, select, onOpen, onActivity }: CardProps) {
    const { t, resolvedLocale } = useTranslation();
    const Icon = KIND_ICON[card.kind];
    const rows = card.rows === null ? null : t('studio_warehouse.models.rows', '{n} rows', { n: card.rows.toLocaleString(resolvedLocale) });
    const details = t('studio_workspace.show_details', 'Details for {name}', { name: card.name });
    const summary = [rows, card.rowPer ? t('studio_table.map.row_per', 'One row per {what}', { what: card.rowPer }) : null].filter(Boolean).join(' · ');
    const fields = card.fields ?? [];
    return (
        <foreignObject x={at.x} y={at.y} width={CARD.width} height={CARD.height} overflow="visible">
            <div data-testid="table-card" data-card-kind={card.kind} data-layer={card.kind} data-status={card.status ?? ''}
                data-draft={card.draft ? 'true' : undefined} data-selected={active} className="studio-table-node">
                <div className="studio-node-head">
                    <button type="button" className="studio-node-open" data-testid="table-card-open" onClick={() => onOpen(card)}>
                        <span className="studio-data-glyph"><Icon size={17} aria-hidden /></span>
                        <span className="min-w-0">
                            <strong className="block truncate" title={card.name}>{card.name}</strong>
                            <span className="block truncate text-xs text-[var(--text-secondary)]">
                                {[kindText(card.kind, t), card.draft ? t('studio_table.draft.on_card', 'Draft') : null].filter(Boolean).join(' · ')}
                            </span>
                        </span>
                    </button>
                    <button type="button" className="studio-node-details studio-plain-icon" aria-label={details} title={details} aria-pressed={active} onClick={() => select(card.id)}>
                        <PanelRight size={15} aria-hidden />
                    </button>
                </div>
                <div className="studio-node-fields">
                    {fields.slice(0, 3).map((field) => <FieldLine key={field.key} field={field} />)}
                    {card.kind === 'source' ? <LoadDetails load={card.load} t={t} /> : null}
                    {fields.length === 0 && card.kind === 'app' ? <span>{t('studio_workspace.open_fields', 'Open the field designer')}</span> : null}
                </div>
                <div className="studio-node-foot">
                    <span className="min-w-0 truncate" title={summary}>{summary}</span>
                    {fields.length > 3 && !card.status ? <span>{t('studio_workspace.more', '+{n} more', { n: fields.length - 3 })}</span> : null}
                    <CardStatusLabel card={card} onActivity={onActivity} />
                </div>
            </div>
        </foreignObject>
    );
}

function lineTitle(line: CardLine, name: (id: string) => string, t: T): string {
    const v = { from: name(line.from), to: name(line.to), field: line.field ?? '' };
    if (line.kind === 'links') return t('studio_table.map.line.links', '{from} links to {to} by {field}', v);
    if (line.kind === 'reads') return t('studio_table.map.line.reads', '{to} is made from {from}', v);
    return t('studio_table.map.line.loads', '{from} loads {to}', v);
}

function Endpoint({ point, glyph }: { point: Placed; glyph: string }) {
    return <g transform={`translate(${point.x},${point.y})`} aria-hidden="true">
        <circle r={9} stroke="currentColor" fill="var(--ui-bg-surface)" />
        <text y={4} textAnchor="middle" fill="currentColor" fontWeight={600} fontSize={12}>{glyph}</text>
    </g>;
}

function Line({ line, at, arrow, name, t }: { line: CardLine; at: Record<string, Placed>; arrow: string; name: (id: string) => string; t: T }) {
    const a = at[line.from];
    const b = at[line.to];
    if (!a || !b) return null;
    const link = line.kind === 'links';
    const { from, to, path, one, many } = linePath(a, b, !link);
    return (
        <g data-line={line.kind} data-from={line.from} data-to={line.to}>
            <path d={path} stroke="currentColor" strokeWidth={1.6} fill="none" strokeDasharray={link ? undefined : '5 4'}
                markerEnd={link ? undefined : `url(#${arrow})`}>
                <title>{lineTitle(line, name, t)}</title>
            </path>
            {link ? <><Endpoint point={many} glyph="∗" /><Endpoint point={one} glyph="1" /></> :
                <circle cx={from.x} cy={from.y} r={3} fill="currentColor" />}
            <circle cx={to.x} cy={to.y} r={2} fill="currentColor" />
        </g>
    );
}

/** Separate sibling ports so the two ends of a one-to-many link are legible at normal zoom. */
function linePath(a: Placed, b: Placed, flow: boolean) {
    if (flow && b.x > a.x) {
        const from = { x: a.x + CARD.width, y: a.y + CARD.height / 2 };
        const to = { x: b.x, y: b.y + CARD.height / 2 };
        const mid = (from.x + to.x) / 2;
        const path = `M${from.x} ${from.y} C${mid} ${from.y}, ${mid} ${to.y}, ${to.x} ${to.y}`;
        return { from, to, path, one: to, many: from };
    }
    const direction = Math.sign(b.y - a.y);
    const side = Math.sign(b.x - a.x);
    const offset = Math.min(68, Math.abs(b.x - a.x) * 0.3) * side;
    const from = direction ? { x: a.x + CARD.width / 2 + offset, y: a.y + (direction > 0 ? CARD.height : 0) } : edgePoint(a, b);
    const to = direction ? { x: b.x + CARD.width / 2 - offset, y: b.y + (direction < 0 ? CARD.height : 0) } : edgePoint(b, a);
    const mid = (from.y + to.y) / 2;
    const dx = direction ? 0 : side * 15;
    const dy = direction * 15;
    const path = `M${from.x} ${from.y} L${from.x + dx} ${from.y + dy} C${from.x} ${mid}, ${to.x} ${mid}, ${to.x - dx} ${to.y - dy} L${to.x} ${to.y}`;
    return { from, to, path, many: { x: from.x + dx, y: from.y + dy }, one: { x: to.x - dx, y: to.y - dy } };
}

function searchMap(map: TablesMap, words: string): TablesMap {
    const q = words.trim().toLocaleLowerCase();
    if (!q) return map;
    const has = (s?: string) => s?.toLocaleLowerCase().includes(q);
    const cards = map.cards.filter((card) => has(card.name) || card.fields?.some((f) => has(f.key) || has(f.name)));
    const ids = new Set(cards.map((c) => c.id));
    return { cards, lines: map.lines.filter((l) => ids.has(l.from) && ids.has(l.to)) };
}

function Viewport({ shown, selected, select, p }: { shown: TablesMap; selected?: string; select: (id: string) => void; p: CanvasProps }) {
    const { t } = useTranslation();
    const arrow = `tables-arrow-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const v = useMapViewport(shown);
    const { at, width, height } = v.layout;
    const name = (id: string) => shown.cards.find((c) => c.id === id)?.name ?? id;
    return (
        <div className="studio-plot">
            <div {...v.events} className="studio-pan">
                <svg width={width * v.scale} height={height * v.scale} viewBox={`0 0 ${width} ${height}`} role="group"
                    aria-label={t('studio_table.map.aria', 'Tables of this app')} data-testid="tables-map">
                    <defs>
                        <marker id={arrow} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                            <path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" />
                        </marker>
                    </defs>
                    {shown.lines.map((l) => <Line key={JSON.stringify(l)} line={l} at={at} arrow={arrow} name={name} t={t} />)}
                    {shown.cards.map((c) => <Card key={c.id} card={c} at={at[c.id]} active={selected === c.id} select={select} onOpen={p.onOpen} onActivity={p.onActivity} />)}
                </svg>
            </div>
            {shown.lines.some((l) => l.kind !== 'links') && <div className="studio-model-legend">
                <span>{t('studio_workspace.legend_input', 'Data flow')}</span>
                {shown.lines.some((l) => l.kind === 'links') && <span>{t('studio_workspace.legend_link', 'Relationship')}</span>}
            </div>}
            <div className="studio-zoom">
                <button type="button" disabled={!v.smaller} onClick={() => v.change(-0.15)} aria-label={t('studio_workspace.zoom_out', 'Zoom out')}><Minus size={15} /></button>
                <button type="button" onClick={v.reset} title={t('studio_workspace.zoom_reset', 'Reset zoom')}>{Math.round(v.scale * 100)}%</button>
                <button type="button" disabled={!v.bigger} onClick={() => v.change(0.15)} aria-label={t('studio_workspace.zoom_in', 'Zoom in')}><Plus size={15} /></button>
                <button type="button" onClick={v.fit} aria-label={t('studio_workspace.fit', 'Fit all tables')}><Maximize size={15} /></button>
            </div>
        </div>
    );
}

export default function TablesCanvas(p: CanvasProps) {
    const { t } = useTranslation();
    const canvas = useRef<HTMLDivElement>(null);
    const [selected, setSelected] = useState<{ id: string } | null>();
    const shown = useMemo(() => searchMap(p.map, p.search), [p.map, p.search]);
    const card = selected === null ? undefined : shown.cards.find((c) => c.id === selected?.id) ?? shown.cards[0];
    // Only explicit navigation moves focus. Filtering the map must leave focus in the search field.
    useLayoutEffect(() => {
        if (selected) canvas.current?.querySelector<HTMLElement>('.studio-table-details h3')?.focus();
    }, [selected]);
    function select(id: string) {
        if (!shown.cards.some((c) => c.id === id)) p.onReset();
        setSelected({ id });
    }
    function close() {
        canvas.current?.querySelector<HTMLButtonElement>('.studio-node-details[aria-pressed=true]')?.focus();
        setSelected(null);
    }
    if (!shown.cards.length) return (
        <div className="studio-no-match" role="status">
            {t('studio_workspace.no_match', 'No matching tables.')}
            <Button size="sm" onClick={p.onReset}>{t('studio_workspace.clear', 'Clear search')}</Button>
        </div>
    );
    return (
        <div ref={canvas} className="studio-model" data-details={selected === undefined ? 'auto' : card ? 'open' : 'closed'}>
            <Viewport shown={shown} selected={card?.id} select={select} p={p} />
            {card ? <TableDetails key={card.id} map={p.map} card={card} actions={p} close={close} select={select} /> : null}
        </div>
    );
}
