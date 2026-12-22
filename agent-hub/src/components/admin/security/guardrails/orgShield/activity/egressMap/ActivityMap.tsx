import { ArrowUpRight } from 'lucide-react';
import { useMemo, useRef } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, FOCUS_RING_INSET, TEXT_XS } from '@/ui/cx';
import { REGION_FILL } from '../../shieldPalette';
import type { ShieldEvidence } from '../useShieldEvidence';
import { CountryLayer } from './MapLayers';
import { MapLegend } from './MapLegend';
import { applyZoom, arcPath } from './mapGeometry';
import { lineStyle, lineWidth, pinRadius, toMapDestinations, toOrigin } from './mapModel';
import { useElementSize, useMapModel, type MapModel } from './useMapModel';
import { useWorldAtlas } from './useWorldAtlas';

/** One link to the detailed map. The same projection and placement rules keep
 * unknown locations off the map and put local calls at the organisation. */
export default function ActivityMap({ map, onOpen }: { map: NonNullable<ShieldEvidence['map']>; onOpen: () => void }) {
    const { t } = useTranslation();
    const ref = useRef<HTMLDivElement>(null);
    const atlas = useWorldAtlas();
    const size = useElementSize(ref);
    const destinations = useMemo(() => toMapDestinations(map.destinations ?? []), [map.destinations]);
    const origin = useMemo(() => toOrigin(map.origin), [map.origin]);
    const { geo, model } = useMapModel(atlas, size, destinations, origin);
    const credit = map.geo_db?.available && map.attribution?.text;
    const openMap = t('shield_management.open_map', 'Open the activity map and destination list');
    return (
        <figure className="m-0 pb-3">
            <div ref={ref} className="@container relative h-60 overflow-hidden rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)]">
                {geo && model && <>
                    <svg aria-hidden="true" width={geo.size.w} height={geo.size.h} className="block">
                        <g transform={`translate(${model.home.x},${model.home.y}) scale(${model.home.k})`}>
                            <CountryLayer shapes={geo.shapes} received={model.received} />
                        </g>
                        <Connections model={model} />
                    </svg>
                    <MapLegend showOrigin={!!model.origin} t={t} />
                </>}
                <button type="button" className={cx('group absolute inset-0 z-10 rounded-[var(--ui-radius-md)]', FOCUS_RING_INSET)}
                    aria-label={openMap} onClick={onOpen}>
                    {!model && <span className="inline-block px-8 font-medium text-[var(--ui-text)]">{openMap}</span>}
                    <span className="absolute top-2 right-2 grid size-8 place-items-center rounded-full bg-[var(--ui-bg-surface)] text-[var(--ui-text)] shadow-sm group-hover:bg-[var(--ui-bg-selected)]">
                        <ArrowUpRight size={17} aria-hidden="true" />
                    </span>
                </button>
            </div>
            <figcaption className={cx('mt-2 text-[var(--ui-text-muted)]', TEXT_XS)}>
                {t('shield_management.map_note', 'Only known connection locations are shown. A network edge may differ from the final server.')}
                {credit && <> · {credit}</>}
            </figcaption>
        </figure>
    );
}

function Connections({ model }: { model: MapModel }) {
    const { home, origin, placement, arcs, byHost, maxTotal } = model;
    const source = origin && applyZoom(origin, home);
    return <>
        {arcs.map(arc => {
            const dest = byHost.get(arc.host);
            if (!dest) return null;
            const { colour, dash } = lineStyle(dest);
            return <path key={arc.host} d={arcPath(arc, home)} fill="none" stroke={colour} strokeOpacity={0.65}
                strokeLinecap="round" strokeWidth={lineWidth(dest.total, maxTotal) * 0.65}
                strokeDasharray={dash === 'dashed' ? '5 5' : dash === 'dotted' ? '1 5' : undefined} />;
        })}
        {placement.placed.map(dest => {
            const [x, y] = applyZoom(dest.xy, home);
            const radius = pinRadius(dest.total, maxTotal) * 0.65;
            return <g key={dest.host} transform={`translate(${x},${y})`} fill={REGION_FILL[dest.state]}>
                <circle r={radius + 4} fillOpacity={0.2} />
                <circle r={radius} stroke="var(--ui-bg-surface)" strokeWidth={1.5} />
            </g>;
        })}
        {source && <circle cx={source[0]} cy={source[1]} r={6} fill={REGION_FILL.local} stroke="var(--ui-bg-surface)" strokeWidth={2} />}
    </>;
}
