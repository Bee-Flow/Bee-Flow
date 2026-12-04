import React, { useMemo } from 'react';
import { Toggle } from './Toggle';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

/**
 * Tri-state, org-settings-style card grid for plan-level integrations and
 * beta features.
 *
 *   value === null         → unrestricted (every option auto-included)
 *   value === []           → nothing included
 *   value === [id, …]      → explicit allow-list
 *
 * Visual model mirrors agent-hub/src/components/admin/OrgFeatureTogglesPanel.jsx
 * (lines 214–279). A kit switch per card, quiet category labels, optional
 * grouping.
 *
 * Props:
 *   options        - [{ id, label, description?, category?, isMcp? }]
 *   value          - null | string[]   (tri-state, see above)
 *   onChange       - (next: null | string[]) => void
 *   renderIcon     - (id) => ReactNode   for the 32×32 leading icon
 *   grouped        - bool, group cards by `category`
 *   emptyHint      - shown when options.length === 0
 *   restrictLabel  - copy for the master toggle (default below)
 *
 * Options tagged `isMcp:true` are opt-in: they are NEVER part of the unrestricted
 * (null) set — an unrestricted plan covers the catalog only. In unrestricted mode
 * MCP cards render disabled with a hint to switch to "restrict" mode to add them.
 */
/** One card of the grid. */
export interface FeatureOption {
    id: string;
    label: string;
    description?: string;
    category?: string;
    isMcp?: boolean;
}

interface FeatureCardGridProps {
    options: FeatureOption[];
    value: string[] | null | undefined;
    onChange: (next: string[] | null) => void;
    renderIcon?: ((id: string, item: FeatureOption) => React.ReactNode) | null;
    grouped?: boolean;
    emptyHint?: string;
    restrictLabel?: string;
    restrictDescription?: string;
}

export function FeatureCardGrid({
    options,
    value,
    onChange,
    renderIcon,
    grouped = true,
    emptyHint,
    restrictLabel,
    restrictDescription,
}: FeatureCardGridProps) {
    const { t } = useTranslation();
    const restrictLabelText = restrictLabel ?? t('admin_subscriptions.ui_restrict_label', 'Restrict to selected items');
    const restrictDescriptionText = restrictDescription ?? t('admin_subscriptions.ui_restrict_desc', 'When off, every option is included automatically.');
    const restricted = Array.isArray(value);
    const arrValue = useMemo(() => Array.isArray(value) ? value : [], [value]);
    const selected = useMemo(
        // Unrestricted (null) = all CATALOG options included; MCP servers excluded
        // (they are opt-in and only count when explicitly listed in restricted mode).
        () => new Set(restricted ? arrValue : options.filter(o => !o.isMcp).map(o => o.id)),
        [restricted, arrValue, options]
    );

    const grouping = useMemo<[string, FeatureOption[]][]>(() => {
        if (!grouped) return [['', options]];
        const map = new Map<string, FeatureOption[]>();
        for (const opt of options) {
            const cat = opt.category || t('admin_subscriptions.ui_other', 'Other');
            if (!map.has(cat)) map.set(cat, []);
            (map.get(cat) as typeof options).push(opt);
        }
        return Array.from(map.entries());
    }, [grouped, options, t]);

    const setRestricted = (next: boolean) => {
        // Restricting starts from what the plan included a moment ago. MCP servers
        // are opt-in and were not part of that, so they stay off until picked.
        if (next && !restricted) onChange(options.filter(o => !o.isMcp).map(o => o.id));
        else if (!next && restricted) onChange(null);
    };
    const toggleOne = (id: string): unknown => {
        if (!restricted) return;
        onChange(selected.has(id) ? arrValue.filter(x => x !== id) : [...arrValue, id]);
    };

    if (options.length === 0 && emptyHint) {
        return (
            <div className={cx('rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-3 py-3 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {emptyHint}
            </div>
        );
    }

    return (
        <div>
            <div className="mb-4">
                <Toggle
                    checked={restricted}
                    onChange={setRestricted}
                    label={restrictLabelText}
                    description={restrictDescriptionText}
                />
                {restricted && (
                    <div className={cx('mt-2 flex items-center justify-between gap-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        <span>{t('admin_subscriptions.ui_of_included', '{count} of {total} included in this plan.', { count: arrValue.length, total: options.length })}</span>
                        <div className="flex gap-1">
                            <Button variant="ghost" size="sm" onClick={() => onChange(options.map(o => o.id))}>
                                {t('admin_subscriptions.ui_select_all', 'Select all')}
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => onChange([])}>
                                {t('admin_subscriptions.ui_clear', 'Clear')}
                            </Button>
                        </div>
                    </div>
                )}
            </div>

            <div className={cx('space-y-6', !restricted && 'opacity-70')}>
                {grouping.map(([cat, opts]) => (
                    <div key={cat || '_'}>
                        {grouped && cat && (
                            <div className={cx('mb-2 font-medium text-[var(--ui-text-subtle)]', TEXT_SM)}>
                                {cat}
                            </div>
                        )}
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                            {opts.map(o => (
                                <FeatureCard
                                    key={o.id}
                                    item={o}
                                    selected={selected.has(o.id)}
                                    disabled={!restricted}
                                    lockedHint={!restricted && o.isMcp ? 'Restrict to add' : null}
                                    icon={renderIcon ? renderIcon(o.id, o) : null}
                                    onToggle={() => toggleOne(o.id)}
                                />
                            ))}
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}

interface FeatureCardProps {
    item: FeatureOption;
    icon: React.ReactNode;
    selected: boolean;
    disabled: boolean;
    onToggle: () => void;
    lockedHint: string | null;
}

function FeatureCard({ item, selected, disabled, icon, onToggle, lockedHint }: FeatureCardProps) {
    const interactive = !disabled;
    return (
        <div
            role="button"
            tabIndex={interactive ? 0 : -1}
            aria-disabled={disabled}
            // The switch toggles by itself; a click or a key on it must not toggle twice.
            onClick={e => interactive && !(e.target as Element).closest('[role="switch"]') && onToggle()}
            onKeyDown={e => {
                if (!interactive || e.target !== e.currentTarget) return;
                if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onToggle(); }
            }}
            className={cx(
                'flex items-center gap-3 rounded-[var(--ui-radius-lg)] border p-3 transition-colors',
                selected
                    ? 'border-[var(--ui-border-strong)] bg-[var(--ui-bg-selected)]'
                    : 'border-[var(--ui-border)] bg-[var(--ui-bg-surface)]',
                interactive ? 'cursor-pointer hover:border-[var(--ui-border-strong)]' : 'cursor-not-allowed',
                FOCUS_RING,
            )}
        >
            <div
                className={cx(
                    'flex size-9 shrink-0 items-center justify-center rounded-[var(--ui-radius-md)]',
                    selected ? 'bg-[var(--ui-bg-surface)] text-[var(--ui-text)]' : 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]',
                )}
            >
                {icon || <span className={cx('font-semibold', TEXT_XS)}>{(item.label || item.id || '?').slice(0, 2)}</span>}
            </div>
            <div className="min-w-0 flex-1">
                <p className={cx('truncate font-medium text-[var(--ui-text)]', TEXT_MD)} title={item.label}>{item.label}</p>
                {item.description && (
                    <p className={cx('line-clamp-2 text-[var(--ui-text-muted)]', TEXT_SM)}>{item.description}</p>
                )}
            </div>
            {lockedHint ? (
                <span className={cx('shrink-0 whitespace-nowrap font-medium text-[var(--ui-text-subtle)]', TEXT_XS)}>{lockedHint}</span>
            ) : (
                <span className="shrink-0">
                    <Toggle checked={selected} disabled={disabled} onChange={() => interactive && onToggle()} ariaLabel={item.label} />
                </span>
            )}
        </div>
    );
}
