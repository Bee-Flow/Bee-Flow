import { FEATURE_OPTIONS } from '../constants';
import { cx, TEXT_MD } from '@/ui/cx';
import { Checkbox } from '@/ui/fields';

/**
 * Reproduces the original FeatureCheckboxes semantics:
 *   selected.length === 0  →  ALL features allowed
 *   selected               →  explicit allow-list
 *
 * Each feature is a kit checkbox in a tile the whole of which is its label.
 */
interface FeatureChipGridProps {
    selected?: string[];
    onChange: (next: string[]) => void;
}

export function FeatureChipGrid({ selected = [], onChange }: FeatureChipGridProps) {
    const allOn = selected.length === 0;

    const toggle = (id: string) => {
        if (allOn) {
            // Start opting out
            onChange(FEATURE_OPTIONS.filter(o => o.id !== id).map(o => o.id));
            return;
        }
        const has = selected.includes(id);
        const next = has ? selected.filter(x => x !== id) : [...selected, id];
        // If user re-enables everything, collapse back to "all"
        onChange(next.length === FEATURE_OPTIONS.length ? [] : next);
    };

    return (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {FEATURE_OPTIONS.map(f => {
                const on = allOn || selected.includes(f.id);
                return (
                    <label
                        key={f.id}
                        className={cx(
                            'flex h-[var(--ui-height-control)] min-w-0 cursor-pointer items-center gap-2 rounded-[var(--ui-radius-md)] border px-3 transition-colors',
                            on
                                ? 'border-[var(--ui-border-strong)] bg-[var(--ui-bg-selected)] text-[var(--ui-text)]'
                                : 'border-[var(--ui-border)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)]',
                            TEXT_MD,
                        )}
                    >
                        <Checkbox checked={on} onChange={() => toggle(f.id)} />
                        <span className="truncate" title={f.label}>{f.label}</span>
                    </label>
                );
            })}
        </div>
    );
}
