import { Check, Copy } from 'lucide-react';
import { memo, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_MD, TEXT_XS } from '@/ui/cx';
import { IconButton } from '@/ui/IconButton';

interface GuiStringRowProps {
    stringKey: string;
    defaultValue: string;
    translation: string;
    onSave: (key: string, value: string) => void;
    isSaved: boolean;
    isEnglish: boolean;
}

/**
 * The translation cell is an inline edit, not a form field: no box until it is
 * focused (then the kit's strong border and focus ring), so a page of a hundred
 * rows reads as a table and not as a hundred stacked fields.
 */
const INLINE_INPUT = cx(
    'h-8 w-full min-w-0 rounded-[var(--ui-radius-md)] border bg-transparent px-2 text-[var(--ui-text)] transition-colors duration-[var(--ui-motion-fast)]',
    'placeholder:text-[var(--ui-text-subtle)] hover:border-[var(--ui-border)] focus:border-[var(--ui-border-strong)] focus:bg-[var(--ui-bg-surface)]',
    TEXT_MD, FOCUS_RING,
);

/** One key: the English default and an inline translation input that saves on blur. */
const GuiStringRow = memo(function GuiStringRow({ stringKey, defaultValue, translation, onSave, isSaved, isEnglish }: GuiStringRowProps) {
    const { t } = useTranslation();
    const [value, setValue] = useState(translation);
    const [editing, setEditing] = useState(false);

    const [prevTranslation, setPrevTranslation] = useState(translation);
    if (prevTranslation !== translation) {
        setPrevTranslation(translation);
        setValue(translation);
    }

    const handleBlur = () => {
        setEditing(false);
        if (value !== translation) onSave(stringKey, value);
    };

    const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') { setValue(translation); setEditing(false); }
    };

    return (
        <tr className="group border-b border-[var(--ui-border)] transition-colors last:border-b-0 hover:bg-[var(--ui-bg-hover)]">
            <td className={cx('break-all px-3 py-2 align-top font-mono text-[var(--ui-text-muted)]', TEXT_XS)}>{stringKey}</td>
            <td className={cx('px-3 py-2 align-top text-[var(--ui-text)]', TEXT_MD)}>{defaultValue}</td>
            <td className="px-3 py-1 align-top">
                {isEnglish ? (
                    <span className={cx('block py-1 text-[var(--ui-text-muted)]', TEXT_MD)}>{defaultValue}</span>
                ) : (
                    <div className="flex items-center gap-1">
                        <input
                            value={value}
                            onChange={e => setValue(e.target.value)}
                            onFocus={() => setEditing(true)}
                            onBlur={handleBlur}
                            onKeyDown={handleKeyDown}
                            placeholder={defaultValue}
                            aria-label={stringKey}
                            className={cx(INLINE_INPUT, editing ? 'border-[var(--ui-border-strong)]' : 'border-transparent')}
                        />
                        {isSaved && <Check className="size-4 shrink-0 text-[var(--ui-success)]" aria-label={t('admin_languages.saved', 'Saved')} />}
                        {!value && (
                            <IconButton
                                icon={Copy}
                                size="sm"
                                label={t('admin_languages.copy_default_short', 'Copy default')}
                                onClick={() => { setValue(defaultValue); onSave(stringKey, defaultValue); }}
                                className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
                            />
                        )}
                    </div>
                )}
            </td>
        </tr>
    );
});

export default GuiStringRow;
