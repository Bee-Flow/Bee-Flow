import { Check } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Checkbox } from '@/ui/fields';
import { matchingItems, sectionsOf, type PermissionItem } from './roleModel';

interface PermissionChecklistProps {
    items: readonly PermissionItem[];
    selected: ReadonlySet<string>;
    /** Absent: the list is only read (the permissions a role always carries, or a viewer who may not edit). */
    onToggle?: (id: string) => void;
    /** Read-only list of what is always included: ticks instead of checkboxes, no counts. */
    fixed?: boolean;
    search: string;
    disabled?: boolean;
}

/** The permissions of a role as a list per category: a header with "n of m", a checkbox, a name and what it allows. */
export default function PermissionChecklist({ items, selected, onToggle, fixed = false, search, disabled = false }: PermissionChecklistProps) {
    const { t } = useTranslation();
    const sections = sectionsOf(t, items);
    const visible = new Set(matchingItems(items, search).map((i) => i.id));
    const shown = sections.map((s) => ({ ...s, rows: s.items.filter((i) => visible.has(i.id)) })).filter((s) => s.rows.length > 0);
    if (shown.length === 0) {
        return <p className={cx('m-0 py-2 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('admin_people.roles_no_match', 'No permission matches your search.')}</p>;
    }
    return (
        <div className="flex flex-col gap-4">
            {shown.map((section) => (
                <section key={section.group} aria-label={section.label}>
                    <h4 className={cx('m-0 mb-1 flex items-baseline justify-between font-medium text-[var(--ui-text-subtle)]', TEXT_XS)}>
                        <span>{section.label}</span>
                        {!fixed && (
                            <span>{t('admin_people.roles_n_of_m', '{n} of {m}', { n: section.items.filter((i) => selected.has(i.id)).length, m: section.items.length })}</span>
                        )}
                    </h4>
                    <ul className="m-0 flex list-none flex-col divide-y divide-[var(--ui-border)] p-0">
                        {section.rows.map((p) => {
                            const on = selected.has(p.id);
                            // Not held by the editor: can be taken off a role, never added.
                            const locked = p.held === false && !on;
                            return (
                                <li key={p.id}>
                                    {fixed ? (
                                        <div className="flex items-start gap-3 py-2.5">
                                            <Check className="mt-0.5 size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                                            <PermissionText label={p.label} desc={p.desc} on />
                                        </div>
                                    ) : (
                                        <label htmlFor={`perm-${p.id}`} className={cx('flex items-start gap-3 py-2.5', onToggle && !disabled ? 'cursor-pointer' : 'cursor-default')}>
                                            <Checkbox
                                                checked={on}
                                                onChange={() => onToggle?.(p.id)}
                                                disabled={!onToggle || disabled || locked}
                                                id={`perm-${p.id}`}
                                                data-testid={`perm-${p.id}`}
                                                className="mt-0.5"
                                            />
                                            <PermissionText label={p.label} desc={p.desc} on={on} />
                                            {locked && <span className={cx('ml-auto shrink-0 text-[var(--ui-text-muted)]', TEXT_XS)}>{t('admin_people.roles_not_held', 'You do not have this yourself')}</span>}
                                        </label>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                </section>
            ))}
        </div>
    );
}

function PermissionText({ label, desc, on }: { label: string; desc: string; on: boolean }) {
    return (
        <span className="flex min-w-0 flex-col">
            <span className={cx(on ? 'font-medium text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)]', TEXT_MD)}>{label}</span>
            {desc && <span className={cx('mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>{desc}</span>}
        </span>
    );
}
