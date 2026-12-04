/** The change against the previous period (the web's DeltaPill): green when it moved the good way, red otherwise. */

import React from 'react';

import { useTranslation } from '@/core/i18n';
import { Badge } from '@/shared/ui';

import { formatDelta, type DeltaUnit } from '../model/format';

export function DeltaBadge({
    delta,
    unit,
    goodWhenDown = false,
}: {
    delta: number | null | undefined;
    unit: DeltaUnit;
    /** A fall is the good direction (cost, dormant seats). */
    goodWhenDown?: boolean;
}) {
    const t = useTranslation();
    const formatted = formatDelta(delta, unit, { same: t('usage.delta_same', 'same'), pts: t('usage.delta_pts', 'pts') });
    if (!formatted) return null;
    const { direction, text } = formatted;
    const tone = direction === 'same' ? 'neutral' : (direction === 'down') === goodWhenDown ? 'success' : 'error';
    return <Badge label={text} tone={tone} />;
}
