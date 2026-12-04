import { Save, Trash2, CheckCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { TextField } from '@/ui/fields';
import { cx, TEXT_SM } from '@/ui/cx';
import { Field } from '../ui/Input';

interface StripeKeyFieldProps {
    label: ReactNode;
    type?: string;
    placeholderConfigured?: string;
    placeholderEmpty?: string;
    configured?: boolean;
    value: string;
    onChange: (value: string) => void;
    onSave: () => void;
    onClear?: () => void;
    busy?: boolean;
}

export function StripeKeyField({ label, type = 'password', placeholderConfigured, placeholderEmpty, configured, value, onChange, onSave, onClear, busy }: StripeKeyFieldProps) {
    const { t } = useTranslation();
    return (
        <Field
            label={
                <span className="inline-flex items-center gap-2">
                    {label}
                    {configured && (
                        <span className={cx('inline-flex items-center gap-1 font-normal text-[var(--ui-text-muted)]', TEXT_SM)}>
                            <CheckCircle className="size-3.5 text-[var(--ui-success)]" aria-hidden="true" /> {t('admin_subscriptions.stripe_key_saved', 'saved')}
                        </span>
                    )}
                </span>
            }
            className="mb-4"
        >
            <div className="flex items-center gap-2">
                <TextField
                    type={type}
                    value={value}
                    onChange={e => onChange(e.target.value)}
                    placeholder={configured ? placeholderConfigured : placeholderEmpty}
                    className="flex-1 font-mono"
                />
                {value ? (
                    <Button variant="secondary" icon={Save} onClick={onSave} busy={busy}>{t('admin_subscriptions.stripe_key_save', 'Save')}</Button>
                ) : configured && onClear ? (
                    <IconButton icon={Trash2} label={t('admin_subscriptions.access_remove', 'Remove')} onClick={onClear} disabled={busy} />
                ) : null}
            </div>
        </Field>
    );
}
