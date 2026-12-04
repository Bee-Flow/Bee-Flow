// Single global date-range control, first for the Usage & Monitoring
// dashboard, now shared (website analytics, the Privacy Shield activity tab).
// Replaces the old top-level 7d/30d/90d buttons AND the per-panel
// Today/7d/30d/All/Custom selectors that Feedback & Terminations carried.
// Controlled: owns no state — parent holds `range` and re-fetches on change.
//
// The presets are the kit's SegmentedControl (a radio group: one period among
// a few, the arrow keys move and choose). Its accessible name is "Range", so no
// visible eyebrow is drawn. The custom pickers use the kit's field recipe.

import { Calendar } from 'lucide-react';
import type { TranslateFn } from '@/hooks/useTranslation';
import { cx, TEXT_SM } from '@/ui/cx';
import { FIELD } from '@/ui/fields';
import { SegmentedControl } from '@/ui/SegmentedControl';

export interface UsageRange {
    preset: string;
    customStart: string;
    customEnd: string;
}

const PRESETS = [
    { id: 'today', key: 'usage.range_today', label: 'Today' },
    { id: '24h', key: 'usage.range_24h', label: '24h' },
    { id: '7d', key: 'usage.range_7d', label: '7d' },
    { id: '30d', key: 'usage.range_30d', label: '30d' },
    { id: '90d', key: 'usage.range_90d', label: '90d' },
    { id: 'all', key: 'usage.range_all', label: 'All' },
    { id: 'custom', key: 'usage.range_custom', label: 'Custom' },
];

// Date → value for an <input type="datetime-local"> (local time, no seconds).
// The same as pages/settings/usage/format.ts toLocalInput, which a shared
// component may not import (components never import from pages).
function localInputValue(date: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// Initial range object. Custom start/end seed the pickers (last 30 days) but are
// only used once the user selects the Custom preset.
export function defaultRange(preset = '30d'): UsageRange {
    const end = new Date();
    const start = new Date();
    start.setDate(start.getDate() - 30);
    start.setHours(0, 0, 0, 0);
    return { preset, customStart: localInputValue(start), customEnd: localInputValue(end) };
}

// A date picker the height of the segments beside it (a toolbar control).
const DATE_INPUT = cx(FIELD, 'h-8 px-2');

export default function RangeControl({ range, onChange, t, presets }: {
    range: UsageRange;
    onChange: (next: UsageRange) => void;
    t?: TranslateFn;
    presets?: string[];
}) {
    const tr = (k: string, fb: string) => (t ? t(k, fb) : fb);
    const setPreset = (preset: string) => onChange({ ...range, preset });
    const setCustom = (patch: Partial<UsageRange>) => onChange({ ...range, ...patch, preset: 'custom' });
    // Optional subset (array of preset ids) for compact hosts — the Privacy
    // Shield Activity tab shows 7d/30d/90d only. Default: all presets.
    const shown = Array.isArray(presets) ? PRESETS.filter(p => presets.includes(p.id)) : PRESETS;
    const options = shown.map(p => ({ id: p.id, label: tr(p.key, p.label), icon: p.id === 'custom' ? Calendar : undefined }));

    return (
        <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl options={options} value={range.preset} onChange={setPreset} label={tr('usage.range', 'Range')} />
            {range.preset === 'custom' && (
                <div className="flex items-center gap-2">
                    <input type="datetime-local" aria-label={tr('admin_ui.range_from', 'From')} value={range.customStart} max={range.customEnd} onChange={e => setCustom({ customStart: e.target.value })} className={DATE_INPUT} />
                    <span className={cx(TEXT_SM, 'text-[var(--ui-text-subtle)]')} aria-hidden="true">→</span>
                    <input type="datetime-local" aria-label={tr('admin_ui.range_to', 'To')} value={range.customEnd} min={range.customStart} onChange={e => setCustom({ customEnd: e.target.value })} className={DATE_INPUT} />
                </div>
            )}
        </div>
    );
}
