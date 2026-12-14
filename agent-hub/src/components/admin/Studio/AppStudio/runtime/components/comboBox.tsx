import { useQueryClient } from '@tanstack/react-query';
import { ChevronDown, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Field, INPUT_CLASS, inputStyle } from '../uiBits';
import useAppDataSource from '../useAppDataSource';

/**
 * The searchable picker, shared by `input_relation` and `input_person`.
 *
 * Both pick one thing (or several) out of a list fetched from the server, and
 * both need the same fiddly parts: arrow-key navigation with
 * aria-activedescendant, mouseDown-before-blur so a click lands before the list
 * closes, chips for the multiple case, and distinct loading / error / empty
 * states. Written twice those parts drift — the cell renderers next door had
 * already done exactly that, one growing formats the other never learned.
 *
 * This component owns interaction and presentation only. WHERE the options come
 * from is the caller's business.
 */

/** One pickable option. */
export interface ComboOption {
    id: string | number;
    label: string;
    pinned?: boolean;
}

type ComboId = ComboOption['id'];

interface ComboBoxProps {
    id: string;
    label: string;
    required?: boolean;
    error?: string | null;
    options: ComboOption[];
    selectedIds: ComboId[];
    onPick: (id: ComboId) => void;
    onRemove: (id: ComboId) => void;
    onQueryChange?: (text: string) => void;
    multiple?: boolean;
    disabled?: boolean;
    placeholder?: string | null;
    isLoading?: boolean;
    loadError?: unknown;
    emptyText?: string | null;
    disabledText?: string | null;
    renderOption?: ((option: ComboOption) => ReactNode) | null;
    renderChip?: ((option: ComboOption) => ReactNode) | null;
    pinned?: ComboOption | null;
    /** Component type whose part classes (`bfa-<part>__chips|chip|control|menu|option`) this picker carries. */
    part?: string;
}

/** Fetching needs a react-query provider; previews and the screenshot renderer have none. */
export function useHasQueryClient(): boolean {
    try {
        return !!useQueryClient();
    } catch {
        return false;
    }
}

/**
 * Fetch-only: mirrors a binding into the shared data cache.
 *
 * A picker owns its own fetch because AppDataScope's static screen scan cannot
 * see a binding built from props at render time. Both land on the same cache
 * key, so this is one query, not two.
 */
export function BindingLoader({ binding, sample }: { binding: unknown; sample?: boolean }): null {
    useAppDataSource(binding, { sample });
    return null;
}

// How many rows a picker loads. The server's own ceiling is MAX_RESULT_ROWS
// (1000); this stays well under it. An explicit limit matters because the
// server clamps a MISSING one to 50 — a picker would then search inside the
// first fifty rows only, with nothing on screen to say so.
export const CANDIDATE_LIMIT = 500;

// How many options the list shows at once after filtering.
const VISIBLE_OPTIONS = 50;

function useCombo({ id, options, selectedIds, onPick, onQueryChange, multiple, isLoading, loadError, pinned }: ComboBoxProps) {
    const [query, setQuery] = useState('');
    const [open, setOpen] = useState(false);
    // Which option the arrow keys are on. Without this the list is pointer-only
    // — the options listen on mouseDown and the input has no key handling, so
    // nothing can be picked from the keyboard at all.
    const [activeIndex, setActiveIndex] = useState(-1);


    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        // `pinned` (e.g. "Me") stays at the top and out of the search, because
        // it is the answer often enough to be worth one guaranteed click.
        const head = pinned && !selectedIds.includes(pinned.id) && !q ? [pinned] : [];
        const rest = options
            .filter((c) => !selectedIds.includes(c.id))
            .filter((c) => !pinned || c.id !== pinned.id)
            .filter((c) => !q || String(c.label).toLowerCase().includes(q))
            .slice(0, VISIBLE_OPTIONS);
        return [...head, ...rest];
    }, [options, query, selectedIds, pinned]);

    const pick = (cid: ComboId) => {
        onPick(cid);
        setQuery('');
        onQueryChange?.('');
        setActiveIndex(-1);
        if (!multiple) setOpen(false);
    };

    const shift = (e: KeyboardEvent<HTMLInputElement>) => {
        if (!open) { setOpen(true); return; }
        const count = filtered.length;
        if (!count) return;
        const step = e.key === 'ArrowDown' ? 1 : -1;
        const next = activeIndex < 0 && step === -1 ? count - 1 : (activeIndex + step + count) % count;
        setActiveIndex(next);
        e.currentTarget.ownerDocument.getElementById(`${id}-opt-${filtered[next].id}`)?.scrollIntoView?.({ block: 'nearest' });
    };
    const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            shift(e);
            return;
        }
        if (e.key === 'Enter' && open && (query || activeIndex >= 0)) {
            e.preventDefault();
            if (!loadError && !isLoading && filtered[activeIndex]) pick(filtered[activeIndex].id);
            return;
        }
        if (e.key === 'Escape' && open) {
            e.preventDefault();
            setOpen(false);
            setActiveIndex(-1);
        }
    };

    const change = (text: string) => {
        setQuery(text);
        onQueryChange?.(text);
        setOpen(true);
        setActiveIndex(-1);
    };
    return { query, change, open, setOpen, onKeyDown, filtered, activeIndex, setActiveIndex, pick };
}

type Parts = (name: string) => string;

function Options({ props, state, pc }: { props: ComboBoxProps; state: ReturnType<typeof useCombo>; pc: Parts }) {
    const { id, isLoading, loadError, emptyText, disabled, disabledText, renderOption } = props;
    const { pick, activeIndex, setActiveIndex, filtered } = state;
    const { t } = useTranslation();
    const emptyMessage = emptyText ?? t('studio_apps_runtime.inputs.combo_no_matches', 'No matches.');
    return (
        <div
            className={`absolute z-20 left-0 right-0 top-full mt-1 max-h-48 overflow-y-auto border shadow-lg [background:var(--bg-card)] [border-color:var(--border-default)] [border-radius:var(--app-radius)]${pc('menu')}`}
            role="listbox"
            id={`${id}-listbox`}
        >
            {/* A load error must not read as "no results" — a 403,
                a 500 or a connector that needs reconnecting all
                used to reach the user as the words "no matching
                records", and they concluded the table was empty. */}
            {loadError ? (
                <div
                    className="px-2.5 py-2 text-xs [color:var(--error)]!"
                    role="alert"
                    data-app-combobox-error="true"
                >
                    {String(loadError)}
                </div>
            ) : isLoading ? (
                <div className="px-2.5 py-2 text-xs text-[var(--text-muted)]">{t('studio_apps_runtime.inputs.loading', 'Loading…')}</div>
            ) : filtered.length ? (
                filtered.map((c, i) => (
                    <button
                        key={c.id}
                        id={`${id}-opt-${c.id}`}
                        type="button"
                        role="option"
                        aria-selected={i === activeIndex}
                        // mouseDown so the input's blur cannot
                        // close the list before the pick lands.
                        onMouseDown={(e) => { e.preventDefault(); pick(c.id); }}
                        onMouseEnter={() => setActiveIndex(i)}
                        className={`w-full text-left px-2.5 py-1.5 text-sm hover:bg-[var(--bg-tertiary)]${pc('option')}`}
                        style={{
                            color: 'var(--text-primary)',
                            background: i === activeIndex ? 'var(--bg-tertiary)' : undefined,
                        }}
                    >
                        {renderOption ? renderOption(c) : c.label}
                    </button>
                ))
            ) : (
                <div className="px-2.5 py-2 text-xs text-[var(--text-muted)]">
                    {disabled ? (disabledText || emptyMessage) : emptyMessage}
                </div>
            )}
        </div>
    );
}

export default function ComboBox(props: ComboBoxProps) {
    const { id, label, required, error, options, selectedIds, onRemove, disabled, placeholder, disabledText, renderChip, part } = props;
    const { t } = useTranslation();
    const state = useCombo(props);
    const { query, change, open, setOpen, onKeyDown, filtered, activeIndex } = state;
    const byId = useMemo(() => new Map(options.map((c): [ComboId, ComboOption] => [c.id, c])), [options]);
    const labelFor = (cid: ComboId) => byId.get(cid)?.label ?? String(cid);
    const pc = (name: string) => (part ? ` bfa-${part}__${name}` : '');
    const placeholderText = placeholder ?? t('studio_apps_runtime.inputs.combo_search', 'Search…');
    return (
        <Field part={part} id={id} label={label} required={required} error={error}>
            <div className="flex flex-col gap-2">
                {selectedIds.length ? (
                    <ul className={`flex flex-wrap gap-1.5${pc('chips')}`} aria-label={t('studio_operations.selected_label', '{label} selected', { label })}>
                        {selectedIds.map((cid) => (
                            <li
                                key={cid}
                                className={`inline-flex items-center gap-1 pl-2 pr-1 py-0.5 text-xs font-medium [background:var(--app-primary-soft)] [color:var(--app-primary)]! [border-radius:var(--app-radius)]${pc('chip')}`}
                            >
                                {renderChip ? renderChip(byId.get(cid) || { id: cid, label: labelFor(cid) }) : labelFor(cid)}
                                <button type="button" onClick={() => onRemove(cid)} aria-label={t('studio_operations.remove_choice', 'Remove {label}', { label: labelFor(cid) })} className="[color:inherit]">
                                    <X className="w-3 h-3" aria-hidden="true" />
                                </button>
                            </li>
                        ))}
                    </ul>
                ) : null}
                <div className="relative">
                    <input
                        id={id}
                        type="text"
                        value={query}
                        placeholder={disabled ? (disabledText || placeholderText) : placeholderText}
                        aria-label={t('studio_apps_runtime.inputs.combo_search_label', 'Search {label}', { label })}
                        aria-required={required || undefined}
                        aria-invalid={error ? true : undefined}
                        aria-describedby={error ? `${id}-error` : undefined}
                        disabled={disabled}
                        role="combobox"
                        aria-expanded={open}
                        aria-controls={open ? `${id}-listbox` : undefined}
                        aria-activedescendant={open && activeIndex >= 0 && filtered[activeIndex] ? `${id}-opt-${filtered[activeIndex].id}` : undefined}
                        autoComplete="off"
                        onFocus={() => setOpen(true)}
                        // The delay lets an option's click land first. A shorter
                        // one loses the pick on a slow render.
                        onBlur={() => setTimeout(() => setOpen(false), 150)}
                        onChange={(e) => change(e.target.value)}
                        onKeyDown={onKeyDown}
                        className={`${INPUT_CLASS} pr-7${pc('control')}`}
                        style={inputStyle(error)}
                    />
                    <ChevronDown className="w-4 h-4 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none text-[var(--text-muted)]" aria-hidden="true" />
                    {open && <Options props={props} state={state} pc={pc} />}
                </div>
            </div>
        </Field>
    );
}
