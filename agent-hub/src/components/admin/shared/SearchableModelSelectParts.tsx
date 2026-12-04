import type React from 'react';
import { Check, Eye, EyeOff } from 'lucide-react';
import { FILTER_CHIP_OFF, FILTER_CHIP_ON } from '@/components/shared/adminUi';
import { cx, FOCUS_RING, TEXT_MD, TEXT_XS } from '@/ui/cx';
import { getModelMeta, getModelDisplayName } from '@/api/modelMeta';
import type { ModelEntry } from '@/api/modelMeta';
import type { TranslateFn } from '@/hooks/useTranslation';

// The filter chips and the model rows of SearchableModelSelect, in the member
// kit's dialect: chips as ui/FilterChip draws them (the chosen one a fill),
// quiet sentence-case group labels, the chosen row a fill with a tick.

const GROUP_LABEL = cx('mr-1 font-medium text-[var(--ui-text-subtle)]', TEXT_XS);
const BADGE = cx('shrink-0 rounded-full bg-[var(--ui-bg-subtle)] px-2 py-0.5 font-medium text-[var(--ui-text-muted)]', TEXT_XS);

/** One filter chip: its look and its pressed state come from `on`. */
function Chip({ on, onClick, title, children }: { on: boolean; onClick: () => void; title?: string; children: React.ReactNode }) {
    return <button type="button" aria-pressed={on} onClick={onClick} title={title} className={on ? FILTER_CHIP_ON : FILTER_CHIP_OFF}>{children}</button>;
}

/** A model the picker lists; the provider id tells two hosts of one model apart. */
export interface SelectableModel extends ModelEntry {
    providerId?: string;
}

interface FilterChipsProps {
    t: TranslateFn;
    providerNames: string[];
    activeProvider: string | null;
    setActiveProvider: (provider: string | null) => void;
    familyList: string[];
    activeFamily: string | null;
    setActiveFamily: (family: string | null) => void;
    hiddenCount: number;
    canToggleHidden: boolean;
    showHidden: boolean;
    setShowHidden: React.Dispatch<React.SetStateAction<boolean>>;
}

/** The provider, hidden and family chips above the list. */
export function FilterChips({
    t, providerNames, activeProvider, setActiveProvider, familyList, activeFamily, setActiveFamily, hiddenCount, canToggleHidden, showHidden, setShowHidden,
}: FilterChipsProps) {
    return (
        <div className="space-y-2 px-5 pb-3">
            {/* Provider filter */}
            <div className="flex items-center gap-1.5 flex-wrap">
                <span className={GROUP_LABEL}>{t('admin_shared.model_select_provider', 'Provider')}</span>
                <Chip on={!activeProvider} onClick={() => setActiveProvider(null)}>{t('admin_shared.model_select_all', 'All')}</Chip>
                {providerNames.map(p => (
                    <Chip key={p} on={activeProvider === p} onClick={() => setActiveProvider(activeProvider === p ? null : p)}>{p}</Chip>
                ))}
            </div>
            {/* Hidden toggle — only render when there's something to manage */}
            {(hiddenCount > 0 || canToggleHidden) && (
                <div className="flex items-center gap-1.5 flex-wrap">
                    <span className={GROUP_LABEL}>{t('admin_shared.model_select_hidden', 'Hidden')}</span>
                    <Chip
                        on={showHidden}
                        onClick={() => setShowHidden(s => !s)}
                        title={hiddenCount === 0 ? t('admin_shared.model_select_none_hidden', 'No models hidden yet') : hiddenCount === 1 ? t('admin_shared.model_select_hidden_one', '{count} model hidden', { count: hiddenCount }) : t('admin_shared.model_select_hidden_many', '{count} models hidden', { count: hiddenCount })}
                    >
                        {showHidden ? t('admin_shared.model_select_showing_hidden', 'Showing hidden ({count})', { count: hiddenCount }) : t('admin_shared.model_select_show_hidden', 'Show hidden ({count})', { count: hiddenCount })}
                    </Chip>
                </div>
            )}
            {/* Family filter */}
            {familyList.length > 1 && (
                <div className="flex items-center gap-1.5 flex-wrap">
                    <span className={GROUP_LABEL}>{t('admin_shared.model_select_family', 'Family')}</span>
                    <Chip on={!activeFamily} onClick={() => setActiveFamily(null)}>{t('admin_shared.model_select_all', 'All')}</Chip>
                    {familyList.map(f => (
                        <Chip key={f} on={activeFamily === f} onClick={() => setActiveFamily(activeFamily === f ? null : f)}>{f}</Chip>
                    ))}
                </div>
            )}
        </div>
    );
}

interface ModelRowProps {
    t: TranslateFn;
    m: SelectableModel;
    isSelected: boolean;
    isHidden: boolean;
    onPick: () => void;
    onToggleHidden: ((modelId: string) => void) | undefined;
}

/** One model in the picker: tick, name (and id), category, and the hide/unhide toggle. */
export function ModelRow({ t, m, isSelected, isHidden, onPick, onToggleHidden }: ModelRowProps) {
    const meta = getModelMeta(m.id);
    const displayName = getModelDisplayName(m);
    // Local models carry their category on the model itself.
    const cat = meta?.cat || m.cat || '';
    return (
        <div
            className={cx(
                'flex w-full items-stretch rounded-[var(--ui-radius-md)] text-[var(--ui-text)] transition-colors',
                isSelected ? 'bg-[var(--ui-bg-selected)]' : 'hover:bg-[var(--ui-bg-hover)]',
                isHidden && 'opacity-60',
                TEXT_MD,
            )}
        >
            <button
                type="button"
                onClick={onPick}
                className={cx('flex min-h-[var(--ui-height-row)] min-w-0 flex-1 items-center gap-3 rounded-[var(--ui-radius-md)] px-4 py-2 text-left', FOCUS_RING)}
            >
                {/* Checkmark */}
                <span aria-hidden="true" className="flex w-5 shrink-0 justify-center text-[var(--ui-text)]">
                    {isSelected ? <Check className="size-4" /> : null}
                </span>
                {/* Model info */}
                <div className="flex-1 min-w-0">
                    <div className="font-medium flex items-center gap-2">
                        <span className="truncate">{displayName}</span>
                        {isHidden && (
                            <span className={BADGE}>{t('admin_shared.model_select_hidden', 'Hidden')}</span>
                        )}
                    </div>
                    {displayName !== m.id && (
                        <div className={cx('mt-0.5 truncate text-[var(--ui-text-subtle)]', TEXT_XS)}>{m.id}</div>
                    )}
                </div>
                {/* Category badge */}
                {cat && (
                    <span className={BADGE}>{cat}</span>
                )}
            </button>
            {/* Hide / unhide toggle */}
            {onToggleHidden && (
                <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); onToggleHidden(m.id); }}
                    className={cx('flex shrink-0 items-center justify-center rounded-[var(--ui-radius-md)] px-3 text-[var(--ui-text-muted)] transition-colors hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)]', FOCUS_RING)}
                    title={isHidden ? t('admin_shared.model_select_show_in_tiers', 'Show this model in tier pickers') : t('admin_shared.model_select_hide_from_tiers', 'Hide this model from tier pickers')}
                >
                    {isHidden ? <EyeOff aria-hidden="true" className="size-4" strokeWidth={1.75} /> : <Eye aria-hidden="true" className="size-4" strokeWidth={1.75} />}
                </button>
            )}
        </div>
    );
}
