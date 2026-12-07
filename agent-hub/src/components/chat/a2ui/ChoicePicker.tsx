/**
 * An A2UI ChoicePicker: one option (`mutuallyExclusive`, radio buttons) or several (`multipleSelection`,
 * checkboxes), as a list or as chips; `filterable` adds a box that narrows the options. Its value is a list of the
 * chosen option values in the data model. Chosen chips get an outline and a tick, no fill.
 */
import { Check } from 'lucide-react';
import { useId, useState } from 'react';
import { A2UI_LIMITS, evaluateChecks } from '@shared/a2ui/index.mjs';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Checkbox, SearchField } from '@/ui/fields';
import { CheckMessages, failingChecks } from './checks';
import type { NodeProps } from './nodeProps';
import { evalContext, evalProp, evalText, propString, useA2uiEnv, writablePointer } from './renderEnv';

interface Option { label: string; value: string }

function selectionOf(value: unknown): string[] {
    if (typeof value === 'string') return value ? [value] : [];
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function useOptions({ c, at }: NodeProps): Option[] {
    const env = useA2uiEnv();
    if (!Array.isArray(c.options)) return [];
    return c.options.slice(0, A2UI_LIMITS.options).flatMap((o: unknown): Option[] => {
        if (!o || typeof o !== 'object' || typeof (o as Record<string, unknown>).value !== 'string') return [];
        const { label, value } = o as { label?: unknown; value: string };
        return [{ value, label: evalText(env, at, label) || value }];
    });
}

const CHIP = 'inline-flex min-h-[var(--ui-height-control)] max-w-full items-center gap-1.5 rounded-[var(--ui-radius-md)] border px-3 py-1 text-left transition-colors duration-[var(--ui-motion-fast)] disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:min-h-[var(--ui-height-control-touch)]';

interface OptionsProps {
    options: Option[];
    selected: string[];
    multi: boolean;
    disabled: boolean;
    name: string;
    toggle: (value: string) => void;
}

function Chips({ options, selected, multi, disabled, toggle }: OptionsProps) {
    return options.map(o => {
        const on = selected.includes(o.value);
        return (
            <button
                key={o.value}
                type="button"
                role={multi ? 'checkbox' : 'radio'}
                aria-checked={on}
                disabled={disabled}
                onClick={() => toggle(o.value)}
                className={cx(CHIP, TEXT_MD, FOCUS_RING, on
                    ? 'border-[var(--ui-text)] font-medium text-[var(--ui-text)]'
                    : 'border-[var(--ui-border-strong)] text-[var(--ui-text)] enabled:hover:bg-[var(--ui-bg-subtle)]')}
            >
                {on && <Check aria-hidden="true" strokeWidth={3} className="size-3.5 shrink-0" />}
                <span className="min-w-0 break-words">{o.label}</span>
            </button>
        );
    });
}

function Boxes({ options, selected, multi, disabled, name, toggle }: OptionsProps) {
    return options.map(o => (
        <label key={o.value} className={cx(TEXT_MD, 'inline-flex cursor-pointer items-center gap-2 text-[var(--ui-text)]')}>
            {multi
                ? <Checkbox checked={selected.includes(o.value)} disabled={disabled} onChange={() => toggle(o.value)} />
                : (
                    <input
                        type="radio"
                        name={name}
                        checked={selected.includes(o.value)}
                        disabled={disabled}
                        onChange={() => toggle(o.value)}
                        className={cx('size-4 shrink-0 cursor-pointer accent-[var(--ui-primary)]', FOCUS_RING)}
                    />
                )}
            <span className="min-w-0 break-words">{o.label}</span>
        </label>
    ));
}

export function A2uiChoicePicker(props: NodeProps) {
    const { c, at, shell } = props;
    const env = useA2uiEnv();
    const { t } = useTranslation();
    const name = useId();
    const [filter, setFilter] = useState('');
    const [touched, setTouched] = useState(false);
    const options = useOptions(props);
    const pointer = writablePointer(env, c.value, at);
    const selected = selectionOf(evalProp(env, at, c.value));
    const multi = propString(c, 'variant', 'mutuallyExclusive') === 'multipleSelection';
    const chips = propString(c, 'displayStyle', 'checkbox') === 'chips';
    const label = evalText(env, at, c.label);
    const toggle = (value: string) => {
        if (pointer === null) return;
        setTouched(true);
        const next = multi ? (selected.includes(value) ? selected.filter(v => v !== value) : [...selected, value]) : [value];
        env.setValue(pointer, next);
    };
    const needle = filter.trim().toLowerCase();
    const shown = needle ? options.filter(o => o.label.toLowerCase().includes(needle)) : options;
    const failing = touched ? failingChecks(evaluateChecks(c['@checks'], evalContext(env, at))) : [];
    const list = { options: shown, selected, multi, disabled: pointer === null, name, toggle };
    return (
        <fieldset {...shell.aria} data-a2ui="ChoicePicker" className={cx('m-0 flex min-w-0 flex-col gap-2 border-0 p-0', shell.className)}>
            {label && <legend className={cx(TEXT_SM, 'mb-1.5 p-0 font-medium text-[var(--ui-text)]')}>{label}</legend>}
            {c.filterable === true && <SearchField value={filter} onChange={setFilter} label={t('chat_a2ui.filter_options', 'Filter options')} />}
            <div role={chips ? (multi ? 'group' : 'radiogroup') : undefined} aria-label={chips ? label || undefined : undefined} className={chips ? 'flex flex-wrap gap-2' : 'flex flex-col gap-1.5'}>
                {chips ? <Chips {...list} /> : <Boxes {...list} />}
            </div>
            {needle && shown.length === 0 && <p className={cx(TEXT_XS, 'm-0 text-[var(--ui-text-muted)]')}>{t('chat_a2ui.no_matching_options', 'No options match.')}</p>}
            <CheckMessages id={`${name}-hint`} results={failing} className={cx(TEXT_XS, 'text-[var(--ui-danger)]')} />
        </fieldset>
    );
}
