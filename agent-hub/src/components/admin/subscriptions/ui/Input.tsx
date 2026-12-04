import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { FIELD, Select as KitSelect } from '@/ui/fields';

// The console's form controls on the kit's field recipe (ui/fields); Field adds
// the label-with-inline-hint and the error line its forms use.

interface FieldProps {
    label?: ReactNode;
    hint?: ReactNode;
    error?: ReactNode;
    children?: ReactNode;
    className?: string;
}

export function Field({ label, hint, error, children, className = '' }: FieldProps) {
    return (
        <div className={className}>
            {label && (
                <label className={cx('mb-1.5 block font-medium text-[var(--ui-text)]', TEXT_MD)}>
                    {label}
                    {hint && <span className={cx('ml-1 font-normal text-[var(--ui-text-muted)]', TEXT_SM)}>— {hint}</span>}
                </label>
            )}
            {children}
            {error && <p className={cx('mt-1 text-[var(--ui-danger)]', TEXT_SM)}>{error}</p>}
        </div>
    );
}

export function Input({ className = '', ...rest }: InputHTMLAttributes<HTMLInputElement>) {
    return <input className={cx(FIELD, 'w-full', className)} {...rest} />;
}

export function Textarea({ className = '', rows = 3, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
    return <textarea rows={rows} className={cx(FIELD, 'h-auto w-full resize-y py-2', className)} {...rest} />;
}

export function Select({ className = '', children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
    return (
        <KitSelect wrapperClassName="w-full" className={className} {...rest}>
            {children}
        </KitSelect>
    );
}

interface NumberInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> {
    value?: number | string | null;
    onChange: (value: number | null) => void;
    allowDecimal?: boolean;
}

export function NumberInput({ value, onChange, step = 1, min, max, placeholder = 'Unlimited', className = '', allowDecimal = false, ...rest }: NumberInputProps) {
    return (
        <input
            type="number"
            inputMode={allowDecimal ? 'decimal' : 'numeric'}
            step={step}
            min={min}
            max={max}
            placeholder={placeholder}
            value={value ?? ''}
            onChange={e => {
                const v = e.target.value;
                if (v === '') return onChange(null);
                const parsed = allowDecimal ? parseFloat(v) : parseInt(v, 10);
                onChange(Number.isFinite(parsed) ? parsed : null);
            }}
            className={cx(FIELD, 'w-full', className)}
            {...rest}
        />
    );
}
