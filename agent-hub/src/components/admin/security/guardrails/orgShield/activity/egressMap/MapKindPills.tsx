/**
 * The kind filter, where the map is: "All data", the four kinds found most,
 * the one that is on if it is not among them, and the rest in a "+N more"
 * menu. The same `kind` filter the rest of the pane uses; this is only
 * another place to set it.
 *
 * One row, as wide as its pills: on a narrow card it scrolls sideways
 * rather than wrapping over the map, and it never covers more of the map
 * than the pills themselves.
 */

import type { TranslateFn } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_XS } from '@/ui/cx';
import { fNum } from '@/pages/settings/usage/format';
import type { EgressMapFilters, KindCount } from './egressMapContract';

const TOP = 4;

// Chips over the map: the filter-chip look (selected = a fill), one step smaller so they cover less of it.
const PILL = cx('shrink-0 inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 font-medium whitespace-nowrap transition-colors', TEXT_XS, FOCUS_RING);
const OFF = 'border-[var(--ui-border)] bg-[color-mix(in_srgb,var(--ui-bg-surface)_95%,transparent)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]';
const ON = 'border-transparent bg-[var(--ui-bg-selected)] text-[var(--ui-text)]';

function Pill({ on, label, n, onClick }: { on: boolean; label: string; n?: number; onClick: () => void }) {
    return (
        <button type="button" aria-pressed={on} onClick={onClick} className={`${PILL} ${on ? ON : OFF}`}>
            {label}
            {n !== undefined && (
                <span className={cx('font-semibold tabular-nums', on ? 'text-[var(--ui-text-muted)]' : 'text-[var(--ui-text-subtle)]')}>
                    {fNum(n)}
                </span>
            )}
        </button>
    );
}

/** Which kinds get a pill, and which go in the menu. Exported for its test. */
function splitKinds(kinds: KindCount[], selected: string | null, catLabel: (id: string) => string) {
    const pills = kinds.slice(0, TOP);
    if (selected && !pills.some(k => k.id === selected)) {
        pills.push(kinds.find(k => k.id === selected) || { id: selected, label: catLabel(selected), n: 0 });
    }
    const more = kinds.slice(TOP).filter(k => k.id !== selected);
    return { pills, more };
}

export function MapKindPills({ filters, t }: { filters: EgressMapFilters; t: TranslateFn }) {
    const { kindCounts, selectedKind, onSelectKind, catLabel } = filters;
    if (!kindCounts.length && !selectedKind) return null;
    const { pills, more } = splitKinds(kindCounts, selectedKind, catLabel);
    return (
        <div
            role="group"
            aria-label={t('egress_map.kinds_label', 'Kinds of data')}
            className="absolute left-2.5 top-2.5 z-10 flex gap-[5px] max-w-[calc(100%-62px)] overflow-x-auto [scrollbar-width:none]"
        >
            <Pill on={!selectedKind} label={t('egress_map.kind_all', 'All data')} onClick={() => onSelectKind(null)} />
            {pills.map(k => (
                <Pill key={k.id} on={selectedKind === k.id} label={k.label} n={k.n} onClick={() => onSelectKind(k.id)} />
            ))}
            {more.length > 0 && (
                <select
                    value=""
                    onChange={(e) => { if (e.target.value) onSelectKind(e.target.value); }}
                    aria-label={t('egress_map.kind_more_label', 'More kinds of data')}
                    className={`${PILL} ${OFF} appearance-none field-sizing-content cursor-pointer`}
                >
                    <option value="">{t('egress_map.kind_more', '+{n} more', { n: more.length })}</option>
                    {more.map(k => (
                        <option key={k.id} value={k.id}>
                            {t('egress_map.kind_option', '{kind} ({n})', { kind: k.label, n: fNum(k.n) })}
                        </option>
                    ))}
                </select>
            )}
        </div>
    );
}
