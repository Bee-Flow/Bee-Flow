/**
 * The A2UI inputs with one value: TextField, CheckBox, Slider and DateTimeInput. Each writes what the person enters
 * straight into the surface's local data model (two-way binding) at the path its `value` is bound to; a value that is
 * not bound to a path cannot change. `@checks` messages show under an input once the person has changed it.
 */
import { useId, useState, type ReactNode } from 'react';
import { evaluateChecks } from '@shared/a2ui/index.mjs';
import type { A2uiValidationResult } from '@shared/a2ui/index.mjs';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Checkbox, FIELD, TextField } from '@/ui/fields';
import { CheckMessages, failingChecks } from './checks';
import { dateTimeMode, toInputValue } from './dateTime';
import type { NodeProps, NodeShell } from './nodeProps';
import { evalBool, evalContext, evalProp, evalText, propString, useA2uiEnv, writablePointer } from './renderEnv';

/** The binding of one input: its pointer, a writer, the failing checks once touched. */
function useBinding({ c, at }: NodeProps) {
    const env = useA2uiEnv();
    const [touched, setTouched] = useState(false);
    const pointer = writablePointer(env, c.value, at);
    const write = (value: unknown) => {
        setTouched(true);
        if (pointer !== null) env.setValue(pointer, value);
    };
    const failing = touched ? failingChecks(evaluateChecks(c['@checks'], evalContext(env, at))) : [];
    return { env, pointer, write, failing, invalid: failing.some(r => (r.severity ?? 'error') === 'error') };
}

interface FrameProps {
    shell: NodeShell;
    kind: string;
    label: string;
    inputId: string;
    hintId: string;
    failing: readonly A2uiValidationResult[];
    children: ReactNode;
}

function FieldFrame({ shell, kind, label, inputId, hintId, failing, children }: FrameProps) {
    return (
        <div data-a2ui={kind} className={cx('flex min-w-0 flex-col gap-1.5', shell.className)}>
            {label && <label htmlFor={inputId} className={cx(TEXT_SM, 'font-medium text-[var(--ui-text)]')}>{label}</label>}
            {children}
            <CheckMessages id={hintId} results={failing} className={cx(TEXT_XS, 'text-[var(--ui-danger)]')} />
        </div>
    );
}

const TEXT_TYPES: Record<string, string> = { number: 'number', obscured: 'password', shortText: 'text' };

export function A2uiTextField(props: NodeProps) {
    const { c, at, shell } = props;
    const { env, pointer, write, failing, invalid } = useBinding(props);
    const inputId = useId();
    const hintId = useId();
    const variant = propString(c, 'variant', 'shortText');
    const common = {
        ...shell.aria,
        id: inputId,
        value: evalText(env, at, c.value),
        placeholder: evalText(env, at, c.placeholder) || undefined,
        readOnly: pointer === null,
        'aria-invalid': invalid || undefined,
        'aria-describedby': failing.length > 0 ? hintId : undefined,
    };
    return (
        <FieldFrame shell={shell} kind="TextField" label={evalText(env, at, c.label)} inputId={inputId} hintId={hintId} failing={failing}>
            {variant === 'longText'
                ? <textarea {...common} rows={3} onChange={e => write(e.target.value)} className={cx(FIELD, 'h-auto min-h-[76px] w-full resize-y py-2')} />
                : (
                    <TextField
                        {...common}
                        type={TEXT_TYPES[variant] ?? 'text'}
                        inputMode={variant === 'number' ? 'decimal' : undefined}
                        autoComplete={variant === 'obscured' ? 'off' : undefined}
                        onChange={e => write(e.target.value)}
                        className="w-full"
                    />
                )}
        </FieldFrame>
    );
}

export function A2uiCheckBox(props: NodeProps) {
    const { c, at, shell } = props;
    const { env, pointer, write, failing } = useBinding(props);
    const hintId = useId();
    return (
        <div data-a2ui="CheckBox" className={cx('flex min-w-0 flex-col gap-1', shell.className)}>
            <label className={cx(TEXT_MD, 'inline-flex cursor-pointer items-center gap-2 text-[var(--ui-text)]')}>
                <Checkbox
                    {...shell.aria}
                    checked={evalBool(env, at, c.value)}
                    disabled={pointer === null}
                    aria-describedby={failing.length > 0 ? hintId : undefined}
                    onChange={e => write(e.target.checked)}
                />
                <span className="min-w-0 break-words">{evalText(env, at, c.label)}</span>
            </label>
            <CheckMessages id={hintId} results={failing} className={cx(TEXT_XS, 'text-[var(--ui-danger)]')} />
        </div>
    );
}

function finite(value: unknown, fallback: number): number {
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : fallback;
}

export function A2uiSlider(props: NodeProps) {
    const { c, at, shell } = props;
    const { env, pointer, write, failing } = useBinding(props);
    const inputId = useId();
    const hintId = useId();
    const min = finite(c.min, 0);
    const max = Math.max(min, finite(c.max, 100));
    const steps = finite(c.steps, 0);
    const value = Math.min(max, Math.max(min, finite(evalProp(env, at, c.value), min)));
    return (
        <FieldFrame shell={shell} kind="Slider" label={evalText(env, at, c.label)} inputId={inputId} hintId={hintId} failing={failing}>
            <span className="flex min-w-0 items-center gap-3">
                <input
                    {...shell.aria}
                    id={inputId}
                    type="range"
                    min={min}
                    max={max}
                    step={steps >= 1 ? (max - min) / Math.round(steps) : 'any'}
                    value={value}
                    disabled={pointer === null}
                    onChange={e => write(Number(e.target.value))}
                    className="min-w-0 flex-1 accent-[var(--ui-primary)]"
                />
                <output htmlFor={inputId} className={cx(TEXT_SM, 'min-w-[3ch] text-right tabular-nums text-[var(--ui-text-muted)]')}>
                    {new Intl.NumberFormat(env.locale, { maximumFractionDigits: 2 }).format(value)}
                </output>
            </span>
        </FieldFrame>
    );
}

export function A2uiDateTimeInput(props: NodeProps) {
    const { c, at, shell } = props;
    const { env, pointer, write, failing, invalid } = useBinding(props);
    const inputId = useId();
    const hintId = useId();
    const mode = dateTimeMode(c.enableDate, c.enableTime);
    const bound = (v: unknown) => toInputValue(evalText(env, at, v), mode) || undefined;
    return (
        <FieldFrame shell={shell} kind="DateTimeInput" label={evalText(env, at, c.label)} inputId={inputId} hintId={hintId} failing={failing}>
            <TextField
                {...shell.aria}
                id={inputId}
                type={mode}
                value={toInputValue(evalText(env, at, c.value), mode)}
                min={bound(c.min)}
                max={bound(c.max)}
                readOnly={pointer === null}
                aria-invalid={invalid || undefined}
                aria-describedby={failing.length > 0 ? hintId : undefined}
                onChange={e => write(e.target.value)}
                className={mode === 'time' ? 'w-36' : 'w-56 max-w-full'}
            />
        </FieldFrame>
    );
}
