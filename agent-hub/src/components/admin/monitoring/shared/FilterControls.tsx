import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { SearchField as KitSearchField, Select } from '@/ui/fields';
import { cx, TEXT_XS } from '@/ui/cx';

// The filter row of the monitor's pages: the kit's search box and selects with
// an icon in front, so every page filters with the same controls.

interface SearchFieldProps {
    value: string;
    onChange: (value: string) => void;
    placeholder: string;
    className?: string;
}

/** The kit's search box over a list; the placeholder is its accessible name too. */
export function SearchField({ value, onChange, placeholder, className = '' }: SearchFieldProps) {
    return <KitSearchField value={value} onChange={onChange} label={placeholder} wrapperClassName={className} />;
}

interface SelectFieldProps {
    icon: LucideIcon;
    value: string;
    onChange: (value: string) => void;
    /** The accessible name; the first option says the same to a sighted reader. */
    label: string;
    children: ReactNode;
}

/** A kit select with an icon in front; a chosen value (not the "all" option) sits on a tint. */
export function SelectField({ icon: Icon, value, onChange, label, children }: SelectFieldProps) {
    return (
        <span className="relative inline-flex">
            <Icon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--ui-text-subtle)]" strokeWidth={1.75} aria-hidden="true" />
            <Select
                value={value}
                onChange={e => onChange(e.target.value)}
                aria-label={label}
                className={cx('pl-9', value && 'border-[var(--ui-border-strong)] bg-[var(--ui-bg-subtle)] font-medium')}
            >
                {children}
            </Select>
        </span>
    );
}

/** The filter row: controls on the left, the count of what is left on the right. */
export function FilterRow({ children, count }: { children: ReactNode; count?: ReactNode }) {
    return (
        <div className="flex flex-wrap items-center gap-2">
            {children}
            {count != null && <span className={cx('ml-auto tabular-nums text-[var(--ui-text-muted)]', TEXT_XS)}>{count}</span>}
        </div>
    );
}
