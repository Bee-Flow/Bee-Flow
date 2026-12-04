import type React from 'react';
import { useId } from 'react';
import { AlertCircle } from 'lucide-react';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

/**
 * FormField — label + caption + control + optional error/hint wrapper.
 * Replaces the "tiny `<h3>` label + caption + child" pattern repeated across
 * admin settings panels. Type on the kit's scale: label 14 medium, caption,
 * hint and error 13.
 */

export interface FormFieldProps {
    label?: React.ReactNode;
    /** Caption text shown beneath the label, above the control. */
    description?: React.ReactNode;
    /** Hint text shown beneath the control. */
    hint?: React.ReactNode;
    /** Error message shown beneath the control (replaces hint when set). */
    error?: React.ReactNode;
    /** Optional element rendered to the right of the label. */
    trailing?: React.ReactNode;
    children: React.ReactNode;
    htmlFor?: string;
    className?: string;
}

export default function FormField({
    label,
    description,
    hint,
    error,
    trailing,
    children,
    htmlFor,
    className = '',
}: FormFieldProps) {
    const fallbackId = useId();
    const labelId = htmlFor || fallbackId;
    return (
        <div className={className}>
            {(label != null || trailing != null) && (
                <div className="mb-1.5 flex items-baseline justify-between gap-3">
                    {label != null ? (
                        <label
                            htmlFor={labelId}
                            className={cx(TEXT_MD, 'font-medium text-[var(--ui-text)]')}
                        >
                            {label}
                        </label>
                    ) : <span />}
                    {trailing != null && <div className="shrink-0">{trailing}</div>}
                </div>
            )}
            {description != null && (
                <p className={cx(TEXT_SM, 'mb-2 text-[var(--ui-text-muted)]')}>{description}</p>
            )}
            {children}
            {error != null ? (
                <p className={cx(TEXT_SM, 'mt-1.5 inline-flex items-center gap-1.5 text-[var(--ui-danger)]')}>
                    <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                    {error}
                </p>
            ) : hint != null ? (
                <p className={cx(TEXT_SM, 'mt-1.5 text-[var(--ui-text-muted)]')}>{hint}</p>
            ) : null}
        </div>
    );
}
