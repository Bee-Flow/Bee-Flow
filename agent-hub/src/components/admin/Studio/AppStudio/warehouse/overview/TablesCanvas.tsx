/**
 * The cards of the Tables tab and the lines between them, drawn in one SVG: a card per table (name,
 * kind, a draft of its steps, status, rows in the reader's language, what one row is) and a line per link (∗ at the table that holds it, 1 at the
 * table it points at); with the sources and loaded data shown, an arrow from what fills a table to
 * it. Where the cards sit comes from tablesMapModel.ts placeCards. Clicking a card opens it; clicking its
 * status opens Activity on that table (`onActivity`, the owner's).
 */
import { useId } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { StatusPill } from '@/ui/StatusPill';
import { CARD, edgePoint, placeCards } from './tablesMapModel';
import type { CardKind, CardLine, CardStatus, Placed, TableCard, TablesMap } from './tablesMapModel';

type T = ReturnType<typeof useTranslation>['t'];
const MUTED = 'block truncate text-xs text-[var(--text-tertiary)]';

function kindText(kind: CardKind, t: T): string {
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
    behind: ['paused', 'studio_table.map.status.behind', 'Behind'],
    empty: ['draft', 'studio_table.map.status.empty', 'Not filled yet'],
};

/** A card's status: a button to Activity on that table when the screen can open it, else the pill alone. */
function Status({ card, pill, onActivity, t }: { card: TableCard; pill: [Pill, string, string]; onActivity?: (tableId: string) => void; t: T }) {
    const shown = <StatusPill status={pill[0]} label={t(pill[1], pill[2])} />;
    if (!onActivity || card.kind === 'app') return shown;
    return (
        <button type="button" data-testid="card-status" onClick={() => onActivity(card.id)} className="rounded hover:underline"
            aria-label={t('studio_activity.card_link', 'Activity of {name}', { name: card.name })} title={t('studio_activity.card_link', 'Activity of {name}', { name: card.name })}>
            {shown}
        </button>
    );
}

function Card({ card, at, onOpen, onActivity, format, t }: { card: TableCard; at: Placed; onOpen: (card: TableCard) => void; onActivity?: (tableId: string) => void; format: (n: number) => string; t: T }) {
    const pill = card.status ? PILL[card.status] : null;
    const rows = card.rows === null ? null : t('studio_warehouse.models.rows', '{n} rows', { n: format(card.rows) });
    return (
        <foreignObject x={at.x} y={at.y} width={CARD.width} height={CARD.height}>
            <div data-testid="table-card" data-card-kind={card.kind} data-status={card.status ?? ''} data-draft={card.draft ? 'true' : undefined}
                className="flex h-full w-full flex-col items-start gap-1 rounded-lg border p-3 transition-colors bg-[var(--bg-primary)] border-[var(--border-default)] hover:border-[var(--accent-primary)] focus-within:border-[var(--accent-primary)]">
                <button type="button" data-testid="table-card-open" onClick={() => onOpen(card)} className="flex w-full flex-col items-start gap-1 text-left">
                    <span className="block w-full truncate text-sm font-medium text-[var(--text-primary)]">{card.name}</span>
                    <span className={MUTED}>{[kindText(card.kind, t), card.draft ? t('studio_table.draft.on_card', 'Draft') : null].filter(Boolean).join(' · ')}</span>
                </button>
                {pill ? <Status card={card} pill={pill} onActivity={onActivity} t={t} /> : null}
                <span className={`${MUTED} w-full`}>{[rows, card.rowPer ? t('studio_table.map.row_per', 'One row per {what}', { what: card.rowPer }) : null].filter(Boolean).join(' · ')}</span>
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

/** A point `d` along the line from `a` towards `b`. */
function along(a: Placed, b: Placed, d: number): Placed {
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: a.x + ((b.x - a.x) / len) * d, y: a.y + ((b.y - a.y) / len) * d };
}

function Line({ line, at, arrow, name, t }: { line: CardLine; at: Record<string, Placed>; arrow: string; name: (id: string) => string; t: T }) {
    const a = at[line.from];
    const b = at[line.to];
    if (!a || !b) return null;
    const from = edgePoint(a, b);
    const to = edgePoint(b, a);
    const link = line.kind === 'links';
    const many = along(from, to, 12);
    const one = along(to, from, 12);
    return (
        <g data-line={line.kind} data-from={line.from} data-to={line.to}>
            <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} strokeWidth={1.5} strokeDasharray={link ? undefined : '4 3'}
                className="stroke-[var(--text-tertiary)]" markerEnd={link ? undefined : `url(#${arrow})`}>
                <title>{lineTitle(line, name, t)}</title>
            </line>
            {link ? (
                <>
                    <text x={many.x + 6} y={many.y} className="fill-[var(--text-tertiary)] text-[11px]" aria-hidden="true">∗</text>
                    <text x={one.x + 6} y={one.y} className="fill-[var(--text-tertiary)] text-[11px]" aria-hidden="true">1</text>
                </>
            ) : null}
        </g>
    );
}

export default function TablesCanvas({ map, onOpen, onActivity }: { map: TablesMap; onOpen: (card: TableCard) => void; onActivity?: (tableId: string) => void }) {
    const { t, resolvedLocale } = useTranslation();
    const number = new Intl.NumberFormat(resolvedLocale);
    const format = (n: number) => number.format(n);
    const arrow = `tables-arrow-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const { at, width, height } = placeCards(map);
    const name = (id: string) => map.cards.find((c) => c.id === id)?.name ?? id;
    return (
        <div className="min-h-0 overflow-auto">
            <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="group" aria-label={t('studio_table.map.aria', 'Tables of this app')} data-testid="tables-map">
                <defs>
                    <marker id={arrow} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                        <path d="M 0 0 L 10 5 L 0 10 z" className="fill-[var(--text-tertiary)]" />
                    </marker>
                </defs>
                {map.lines.map((l) => <Line key={`${l.kind}:${l.from}>${l.to}:${l.field ?? ''}`} line={l} at={at} arrow={arrow} name={name} t={t} />)}
                {map.cards.map((c) => (at[c.id] ? <Card key={c.id} card={c} at={at[c.id]} onOpen={onOpen} onActivity={onActivity} format={format} t={t} /> : null))}
            </svg>
        </div>
    );
}
