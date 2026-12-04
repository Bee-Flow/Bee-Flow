/**
 * Zoom in, zoom out, back to the traffic, the whole world: one stacked group
 * in the map's top-right corner. The two last ones are the way home after
 * exploring: "fit" re-frames everything data went to, "world" shows the
 * whole band the map covers.
 */

import { Globe2, Maximize2, Minus, Plus, type LucideIcon } from 'lucide-react';

import type { TranslateFn } from '@/hooks/useTranslation';
import { cx, FOCUS_RING_INSET } from '@/ui/cx';

interface Props {
    onZoomIn: () => void;
    onZoomOut: () => void;
    onFit: () => void;
    onWorld: () => void;
    t: TranslateFn;
}

function Control({ icon: Icon, label, onClick }: { icon: LucideIcon; label: string; onClick: () => void }) {
    return (
        <button
            type="button"
            onClick={onClick}
            aria-label={label}
            title={label}
            className={cx('size-8 grid place-items-center bg-transparent text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)]', FOCUS_RING_INSET)}
        >
            <Icon className="size-4" strokeWidth={1.75} aria-hidden="true" />
        </button>
    );
}

export function MapControls({ onZoomIn, onZoomOut, onFit, onWorld, t }: Props) {
    return (
        <div
            role="group"
            aria-label={t('egress_map.controls', 'Map controls')}
            className="absolute right-2.5 top-2.5 z-10 flex flex-col divide-y divide-[var(--ui-border)] rounded-[var(--ui-radius-md)] overflow-hidden bg-[var(--ui-bg-surface)] border border-[var(--ui-border)]"
        >
            <Control icon={Plus} label={t('egress_map.zoom_in', 'Zoom in')} onClick={onZoomIn} />
            <Control icon={Minus} label={t('egress_map.zoom_out', 'Zoom out')} onClick={onZoomOut} />
            <Control icon={Maximize2} label={t('egress_map.fit', 'Fit to traffic')} onClick={onFit} />
            <Control icon={Globe2} label={t('egress_map.world', 'Whole world')} onClick={onWorld} />
        </div>
    );
}
