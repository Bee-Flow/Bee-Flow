/**
 * One destination in the list under the map: its host, where it is and who
 * runs it, a note when the map cannot show it plainly, what kind of call it
 * was (when the fetched calls say), a bar of its calls with the personal-data
 * part darker, and the count. Hovering lights up its pin; a click filters the
 * whole pane on it.
 */

import { Info } from 'lucide-react';
import { useId } from 'react';

import type { TranslateFn } from '@/hooks/useTranslation';
import { cx, FOCUS_RING_INSET, TEXT_MD, TEXT_XS } from '@/ui/cx';
import { Tag } from '@/ui/Tag';
import { fNum } from '@/pages/settings/usage/format';
import { REGION_FILL } from '../../shieldPalette';
import type { DestinationType } from './egressMapContract';
import type { RowBar } from './destinationGroups';
import { howWeKnow, placeLabel, reasonLabel, shortLocation } from './locationCopy';
import type { MapDestination, UnplacedReason } from './mapModel';

/** The list's four columns; shared with its header so they line up. Two on a narrow card. */
export const LIST_COLUMNS = 'grid gap-3 items-center grid-cols-[minmax(0,1fr)_minmax(56px,96px)_40px] @xl:grid-cols-[minmax(0,1fr)_92px_220px_44px]';

interface Props {
    d: MapDestination;
    bar: RowBar;
    /** Why the map has no pin for it, if that is so. */
    missing: UnplacedReason | null;
    type: DestinationType | undefined;
    selected: boolean;
    lit: boolean;
    onHover: (host: string | null) => void;
    onSelect: (host: string) => void;
    t: TranslateFn;
}

function whereLine(d: MapDestination, t: TranslateFn): string {
    const where = d.state === 'local'
        ? t('admin.shield_activity_own_server', 'your own server')
        : placeLabel(d, t) || shortLocation(d, t);
    return [where, d.operator].filter(Boolean).join(' · ');
}

/** The blue line under a row: how a network edge was seen, or why there is no pin. Never a claim about the vendor. */
function noteFor(d: MapDestination, missing: UnplacedReason | null, t: TranslateFn): string | null {
    if (missing) return reasonLabel(missing, t);
    if (d.state === 'via_network') return howWeKnow(d, t);
    return null;
}

function TypePill({ type, t }: { type: DestinationType | undefined; t: TranslateFn }) {
    if (!type) return null;
    return (
        <Tag label={type === 'web_search' ? t('egress_map.type_web_search', 'Web search') : t('egress_map.type_tool', 'Tool')} className="whitespace-nowrap" />
    );
}

/** The track, the row's calls in a tint of its region, and the personal-data part in the region colour. */
function Bar({ bar, colour }: { bar: RowBar; colour: string }) {
    const clip = useId();
    return (
        <svg className="block w-full h-2 min-w-0" aria-hidden="true">
            <clipPath id={clip}><rect width="100%" height="8" rx="3" /></clipPath>
            <g clipPath={`url(#${clip})`}>
                <rect width="100%" height="8" fill="var(--bg-secondary)" />
                <rect width={`${(bar.calls * 100).toFixed(2)}%`} height="8" fill={colour} fillOpacity={0.22} />
                <rect width={`${(bar.pii * 100).toFixed(2)}%`} height="8" fill={colour} />
            </g>
        </svg>
    );
}

export function DestinationRow({ d, bar, missing, type, selected, lit, onHover, onSelect, t }: Props) {
    const note = noteFor(d, missing, t);
    return (
        <button
            type="button"
            onClick={() => onSelect(d.host)}
            onMouseEnter={() => onHover(d.host)}
            onMouseLeave={() => onHover(null)}
            onFocus={() => onHover(d.host)}
            onBlur={() => onHover(null)}
            aria-pressed={selected}
            aria-label={t('admin.shield_activity_filter_dest', 'Filter on {host}', { host: d.host })}
            data-lit={lit || undefined}
            className={cx(
                LIST_COLUMNS,
                'w-full text-left py-2 pl-9 pr-4 border-t border-[var(--ui-border)] transition-colors hover:bg-[var(--ui-bg-hover)] data-[lit]:bg-[var(--ui-bg-hover)] aria-pressed:bg-[var(--ui-bg-selected)]',
                TEXT_MD, FOCUS_RING_INSET,
            )}
        >
            <span className="min-w-0">
                <span className={cx('block truncate font-mono text-[var(--ui-text)]', TEXT_XS)} title={d.host}>{d.host}</span>
                <span className={cx('block truncate text-[var(--ui-text-muted)]', TEXT_XS)}>{whereLine(d, t)}</span>
                {note && (
                    <span className={cx('flex gap-1.5 items-start mt-1 text-[var(--info-ink)]', TEXT_XS)}>
                        <Info className="size-3 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{note}</span>
                    </span>
                )}
            </span>
            <span className="hidden @xl:block"><TypePill type={type} t={t} /></span>
            <span className="flex items-center gap-2 min-w-0">
                <Bar bar={bar} colour={REGION_FILL[d.state]} />
                <span className={cx('min-w-[34px] shrink-0 whitespace-nowrap text-[var(--ui-text-subtle)] tabular-nums', TEXT_XS)}>
                    {t('egress_map.pd', '{m} pd', { m: fNum(d.piiEvents) })}
                </span>
            </span>
            <span className="text-right font-semibold tabular-nums text-[var(--ui-text)]">{fNum(d.total)}</span>
        </button>
    );
}
