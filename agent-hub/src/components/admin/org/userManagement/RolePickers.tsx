// The two role controls of the user and group editors: the main role (one
// choice, built-in or custom) and the additional roles (any number of chips).

import type { TranslateFn } from '@/hooks/useTranslation';
import { CHIP } from '@/components/shared/adminUi';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { extraRoleOptions, type RoleOption } from './roleOptions';

/** The quiet "Custom" tag next to the name of an organisation's own role. */
function CustomTag({ t }: { t: TranslateFn }) {
    return <span className={cx(CHIP, 'ml-1.5 align-middle')}>{t('admin_role_pick.custom_tag', 'Custom')}</span>;
}

interface MainRoleRadiosProps {
    options: readonly RoleOption[];
    value: string;
    onChange: (roleId: string) => void;
    label: string;
    t: TranslateFn;
}

/** The main role as cards, one per role. */
export function MainRoleRadios({ options, value, onChange, label, t }: MainRoleRadiosProps) {
    return (
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={label}>
            {options.map((r) => {
                const isSelected = value === r.id;
                return (
                    <button
                        key={r.id}
                        type="button"
                        onClick={() => onChange(r.id)}
                        role="radio"
                        aria-checked={isSelected}
                        className={cx(
                            'flex items-start gap-2 rounded-[var(--ui-radius-md)] border p-2.5 text-left transition-colors',
                            isSelected ? 'border-[var(--ui-text)] bg-[var(--ui-bg-selected)]' : 'border-[var(--ui-border)] bg-[var(--ui-bg-surface)] hover:bg-[var(--ui-bg-hover)]',
                            FOCUS_RING,
                        )}
                    >
                        <span aria-hidden="true" className={cx('mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-full border-2', isSelected ? 'border-[var(--ui-text)]' : 'border-[var(--ui-border-strong)]')}>
                            {isSelected && <span className="size-1.5 rounded-full bg-[var(--ui-text)]" />}
                        </span>
                        <span className="min-w-0">
                            <span className={cx('block font-medium text-[var(--ui-text)]', TEXT_SM)}>{r.label}{r.custom && <CustomTag t={t} />}</span>
                            {r.description && <span className={cx('block text-[var(--ui-text-muted)]', TEXT_XS)}>{r.description}</span>}
                        </span>
                    </button>
                );
            })}
        </div>
    );
}

interface ExtraRolesChipsProps {
    options: readonly RoleOption[];
    /** The main role: it is not offered here. */
    main: string;
    selected: readonly string[];
    onChange: (next: string[]) => void;
    /** How many may be held at most; 0 or less = no limit shown. */
    limit: number;
    t: TranslateFn;
}

/** The additional roles as toggle chips: every role except Organisation admin and the main role. */
export function ExtraRolesChips({ options, main, selected, onChange, limit, t }: ExtraRolesChipsProps) {
    const available = extraRoleOptions(options, main);
    const full = limit > 0 && selected.length >= limit;
    if (available.length === 0) return <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('admin_role_pick.extra_none', 'There are no other roles to add.')}</p>;
    return (
        <div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('admin_role_pick.extra_roles', 'Additional roles')}>
                {available.map((r) => {
                    const on = selected.includes(r.id);
                    return (
                        <button
                            key={r.id}
                            type="button"
                            aria-pressed={on}
                            disabled={!on && full}
                            onClick={() => onChange(on ? selected.filter((id) => id !== r.id) : [...selected, r.id])}
                            className={cx(
                                'inline-flex items-center rounded-full border px-2.5 py-1 transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                                TEXT_SM,
                                on ? 'border-[var(--ui-text)] bg-[var(--ui-bg-selected)] text-[var(--ui-text)]' : 'border-[var(--ui-border)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-hover)]',
                                FOCUS_RING,
                            )}
                        >
                            {r.label}{r.custom && <CustomTag t={t} />}
                        </button>
                    );
                })}
            </div>
            {full && <p className={cx('m-0 mt-1 text-[var(--ui-text-muted)]', TEXT_XS)}>{t('admin_role_pick.extra_limit', 'At most {count} additional roles.', { count: limit })}</p>}
        </div>
    );
}
