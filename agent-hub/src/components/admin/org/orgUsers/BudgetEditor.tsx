import { useState } from 'react';
import { Check, X } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { toast } from '@/components/shared/Toast';
import { costLimitToInput, parseCostLimitInput } from '../userManagement/costLimitInput';
import { IconButton } from '@/ui/IconButton';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { TextField } from '@/ui/fields';

interface BudgetEditorProps {
    /** The stored amount in euro; null/undefined = no limit. */
    value: number | null | undefined;
    label: string;
    /** Small text under the editor. */
    hint?: string;
    /** Text after the amount in the view state, e.g. "/mo". */
    suffix?: string;
    /** Show the label as visible text on the left (group settings); otherwise it is only the accessible name. */
    showLabel?: boolean;
    onSave: (value: number | null) => Promise<void>;
}

/** Click-to-edit AI budget: the amount or "No limit", a number input with Check/X when editing. */
export default function BudgetEditor({ value, label, hint, suffix = '', showLabel = false, onSave }: BudgetEditorProps) {
    const { t } = useTranslation();
    const [editing, setEditing] = useState(false);
    const [text, setText] = useState('');
    const [saving, setSaving] = useState(false);
    const noLimit = t('admin_org.cost_limit_placeholder', 'No limit');
    const amount = typeof value === 'number' && value > 0 ? value : null;

    const start = () => { setText(costLimitToInput(value)); setEditing(true); };
    const save = async () => {
        const parsed = parseCostLimitInput(text);
        if (parsed === undefined) {
            toast.error(t('admin_org.cost_limit_invalid', 'Enter a budget above zero, or leave the field empty.'));
            return;
        }
        setSaving(true);
        try {
            await onSave(parsed);
            setEditing(false);
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="flex items-start gap-2">
            {showLabel && <span className={cx('w-28 shrink-0 pt-1.5 text-[var(--ui-text-muted)]', TEXT_SM)}>{label}</span>}
            <div className="min-w-0 flex-1">
                {editing ? (
                    <div className="flex items-center gap-1">
                        <TextField
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="0.01"
                            value={text}
                            onChange={ev => setText(ev.target.value)}
                            onKeyDown={ev => {
                                if (ev.key === 'Enter') void save();
                                if (ev.key === 'Escape') setEditing(false);
                            }}
                            aria-label={label}
                            placeholder={noLimit}
                            className="h-[var(--ui-height-control-sm)] w-28 px-2"
                            autoFocus
                        />
                        <IconButton size="sm" icon={Check} onClick={() => void save()} disabled={saving} label={t('admin_org.budget_save', 'Save budget')} />
                        <IconButton size="sm" icon={X} onClick={() => setEditing(false)} label={t('admin_org.budget_cancel', 'Cancel')} />
                    </div>
                ) : (
                    // A click-to-edit value: stays a text button, with the dialect's focus ring.
                    <button
                        type="button"
                        onClick={ev => { ev.stopPropagation(); start(); }}
                        title={label}
                        aria-label={`${label}: ${amount === null ? noLimit : `€${amount.toFixed(2)}${suffix}`}`}
                        className={cx(
                            'cursor-pointer rounded-[var(--ui-radius-sm)] text-left text-[var(--ui-text-muted)] transition-colors hover:text-[var(--ui-text)]',
                            TEXT_SM, FOCUS_RING, showLabel && 'pt-1.5',
                        )}
                    >
                        {amount === null ? <span className="italic text-[var(--ui-text-subtle)]">{noLimit}</span> : `€${amount.toFixed(2)}${suffix}`}
                    </button>
                )}
                {hint && <p className={cx('m-0 mt-1 text-[var(--ui-text-muted)]', TEXT_XS)}>{hint}</p>}
            </div>
        </div>
    );
}
