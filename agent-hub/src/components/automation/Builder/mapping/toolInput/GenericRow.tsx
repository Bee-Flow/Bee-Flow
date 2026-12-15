import { Trash2 } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ComponentType } from 'react';
import { suggestKeyFromPath } from '../../../../../utils/bindingHelpers';
import { rowInputClass } from '../../flow/settings/formStyles';
import BindingFieldJs from '../BindingField';
import { onBindingDragOver, getBindingDropPath } from '../bindingDnd';
import { AutoMappedPill as AutoMappedPillJs } from '../fieldChrome';
import ValueBuilderJs from '../ValueBuilder';
import { useTranslation } from '../../../../../hooks/useTranslation';
import { freeFieldName, reservedFieldNames } from './fieldNames';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';

// The two value editors are untyped JS; their props are checked there.
const BindingField = BindingFieldJs as unknown as ComponentType<Record<string, unknown>>;
const ValueBuilder = ValueBuilderJs as unknown as ComponentType<Record<string, unknown>>;
const AutoMappedPill = AutoMappedPillJs;
const dropPath = getBindingDropPath as (e: unknown) => string | null;
const rowInput = rowInputClass as (extra?: string, opts?: { invalid?: boolean }) => string;

/** Does this look like a binding path rather than a field name? */
const bindingPath = /^(trigger|steps|vars|secrets|loop|item)[.[]/;
const looksLikePath = (s: string) => /[.\s[\]]/.test(s);

/**
 * Field-NAME input that commits on blur/Enter instead of per keystroke
 * (node-audit B12). A live-controlled input lost focus after each character,
 * took a dropped PATH as the name, and let `__proto__` vanish at run time.
 * Dropping or typing a path now does what the user meant: the name becomes
 * the path's last segment and, on an empty row, the VALUE binds to the path.
 */
function FieldNameInput({ fieldKey, siblingKeys, onCommit, onNameError, onAdoptPath = null, placeholder, label, autoFocus = false }: {
    fieldKey: string;
    siblingKeys: ReadonlySet<string>;
    onNameError?: (invalid: boolean) => void;
    onCommit: (key: string) => void;
    onAdoptPath?: ((path: string, suggested: string) => void) | null;
    placeholder: string;
    label: string;
    autoFocus?: boolean;
}) {
    const { t } = useTranslation();
    const errorId = useId();
    const [text, setText] = useState(fieldKey);
    const [error, setError] = useState<string | null>(null);
    const ref = useRef<HTMLInputElement | null>(null);
    useAdjustOnChange([fieldKey], () => { setText(fieldKey); setError(null); });
    // A freshly added row lands with a generated name: select it so the first
    // keystroke replaces it instead of appending to it.
    useEffect(() => {
        if (!autoFocus) return;
        ref.current?.focus();
        ref.current?.select();
    }, [autoFocus]);

    const report = (message: string | null) => {
        setError(message);
        onNameError?.(!!message);
    };
    const revert = () => { setText(fieldKey); report(null); };
    const commit = (raw?: string) => {
        const entered = (raw ?? text).trim();
        if (entered === fieldKey) return revert();
        if (!entered) {
            setText(fieldKey);
            return report(t('automation_canvas.field_required', 'Name required. The previous name was restored.'));
        }
        const key = looksLikePath(entered) ? suggestKeyFromPath(entered) : entered;
        if (reservedFieldNames.has(key)) return report(t('automation_canvas.field_reserved', '“{name}” is a reserved name.', { name: key }));
        if (onAdoptPath && bindingPath.test(entered)) {
            const next = freeFieldName(key, siblingKeys, fieldKey);
            onAdoptPath(entered, next);
            setText(next);
            return report(null);
        }
        if (key !== fieldKey && siblingKeys.has(key)) return report(t('automation_canvas.field_duplicate', 'A field named “{name}” already exists.', { name: key }));
        report(null);
        if (key !== fieldKey) onCommit(key);
        setText(key);
    };

    return (
        <div className="flex-1 min-w-0">
            <input
                ref={ref}
                type="text"
                value={text}
                onChange={(e) => { setText(e.target.value); if (error) setError(null); }}
                onBlur={() => commit()}
                onKeyDown={e => {
                    if (e.nativeEvent.isComposing) return;
                    // A binding replaces the next textbox with a change button.
                    // Render the button before the browser chooses a Tab target.
                    if (e.key === 'Tab' && !e.shiftKey && bindingPath.test(text.trim())) commit();
                    if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
                    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); revert(); }
                }}
                onDragOver={onBindingDragOver}
                onDrop={(e) => {
                    const path = dropPath(e);
                    if (path) commit(path);
                }}
                placeholder={placeholder}
                aria-label={label}
                aria-invalid={!!error}
                aria-describedby={error ? errorId : undefined}
                className={rowInput('w-full min-h-8 font-mono', { invalid: !!error })}
            />
            {error && <div id={errorId} role="alert" className="mt-1 text-xs text-red-700 dark:text-red-300">{error}</div>}
        </div>
    );
}

export interface GenericRowProps {
    fieldKey: string;
    siblingKeys: ReadonlySet<string>;
    onNameError?: (invalid: boolean) => void;
    value: unknown;
    onChange: (binding: unknown) => void;
    onRename: (key: string) => void;
    onAdoptPath?: ((path: string, suggested: string) => void) | null;
    onRemove: () => void;
    onFocusField?: unknown;
    previewSample?: unknown;
    /** true: the auto-mapper filled it; 'ai': the Auto-map wand's AI fallback did. */
    autoMapped?: boolean | 'ai';
    visual?: boolean;
    nameLabel?: string | null;
    valueLabel?: string | null;
    namePlaceholder?: string;
    valuePlaceholder?: string;
    allowRaw?: boolean;
    autoFocusName?: boolean;
}

/** One user-named row: a field name and its value. */
export default function GenericRow({
    fieldKey, siblingKeys, value, onChange, onRename, onNameError, onAdoptPath = null, onRemove,
    onFocusField, previewSample, autoMapped = false,
    visual = false, nameLabel = null, valueLabel = null,
    namePlaceholder, valuePlaceholder,
    allowRaw = true, autoFocusName = false,
}: GenericRowProps) {
    const { t } = useTranslation();
    const valueHint = valuePlaceholder ?? t('automation_canvas.field_value_hint', 'value');
    const slotLabel = (text: string) => (
        <div className="mb-1 text-xs font-medium text-[var(--text-secondary)]">{text}</div>
    );
    return (
        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-1 gap-y-2 rounded-lg border border-[var(--border-subtle)] p-2.5">
            <div className="min-w-0">
                {nameLabel && slotLabel(nameLabel)}
                <div className="flex items-center gap-1">
                    <FieldNameInput
                        fieldKey={fieldKey}
                        siblingKeys={siblingKeys}
                        onCommit={onRename}
                        onAdoptPath={onAdoptPath}
                        onNameError={onNameError}
                        label={nameLabel || t('automations.parse_json_fields.field_name', 'Field name')}
                        placeholder={namePlaceholder ?? t('automation_canvas.field_name_hint', 'field name')}
                        autoFocus={autoFocusName}
                    />
                    {autoMapped && <AutoMappedPill kind={autoMapped} title={t('automations.generic_row.auto_mapped', 'Auto-mapped')} />}
                </div>
            </div>
            <div className="col-span-2 min-w-0">
                {valueLabel && slotLabel(valueLabel)}
                {visual ? (
                    <ValueBuilder
                        value={value}
                        onChange={onChange}
                        placeholder={valueHint}
                        onFocusField={onFocusField}
                        previewSample={previewSample}
                        allowRaw={allowRaw}
                        label={fieldKey}
                    />
                ) : (
                    <BindingField
                        value={value}
                        onChange={onChange}
                        placeholder={valueHint}
                        onFocusField={onFocusField}
                        previewSample={previewSample}
                    />
                )}
            </div>
            <button
                type="button"
                onClick={onRemove}
                title={t('automations.generic_row.remove_field', 'Remove field')}
                aria-label={t('automations.generic_row.remove_field', 'Remove field')}
                className="col-start-2 row-start-1 self-end inline-flex size-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-red-600 hover:bg-[var(--bg-secondary)] focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
            >
                <Trash2 size={15} aria-hidden />
            </button>
        </div>
    );
}
