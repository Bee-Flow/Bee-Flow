import { Search, Workflow, Package, CornerDownLeft } from 'lucide-react';
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { matchesQuery } from '@/components/automation/librarySearch';
import Modal from '@/components/shared/Modal';
import { useTranslation } from '@/hooks/useTranslation';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';

export interface QuickSwitcherItem {
    id?: string;
    kind: string;
    title?: string;
    subtitle?: string;
    kindLabel?: string;
    search?: string;
}

interface QuickSwitcherProps {
    open: boolean;
    items: QuickSwitcherItem[];
    onPick: (item: QuickSwitcherItem) => void;
    onClose: () => void;
}

/**
 * Cmd/Ctrl+K command palette for the Automations page.
 *
 * Pure presentational + keyboard handling — the parent owns the data
 * and the selection callbacks. Up/Down arrows move the highlight,
 * Enter activates, Escape closes.
 */
export default function QuickSwitcher({ open, items, onPick, onClose }: QuickSwitcherProps) {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const inputRef = useRef<HTMLInputElement>(null);
    const selectedRef = useRef<HTMLButtonElement>(null);

    const listId = useId();
    const [cursor, setCursor] = useState(0);
    useAdjustOnChange([open], () => { setQuery(''); setCursor(0); });
    const filtered = useMemo(() => query.trim() ? items.filter(matchesQuery(query)) : items, [items, query]);
    const highlight = Math.min(cursor, Math.max(0, filtered.length - 1));

    useEffect(() => {
        if (open) selectedRef.current?.scrollIntoView?.({ block: 'nearest' });
    }, [highlight, open, query]);

    const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.nativeEvent.isComposing || !filtered.length) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const step = e.key === 'ArrowDown' ? 1 : -1;
            setCursor((highlight + step + filtered.length) % filtered.length);
        } else if (e.key === 'Enter') {
            e.preventDefault();
            onPick(filtered[highlight]);
        }
    };
    const label = t('studio_misc.quick.label', 'Jump to an automation');
    return (
        <Modal
            open={open}
            onClose={onClose}
            placement="top"
            size="auto"
            variant="bare"
            zIndex={2000}
            initialFocus={inputRef}
            label={label}
            className="max-w-xl rounded-xl border border-[var(--border-default)] bg-[var(--bg-primary)] shadow-2xl overflow-hidden"
        >
            <div>
                <div className="flex items-center gap-2 px-4 py-3 border-b border-[var(--border-default)]">
                    <Search size={16} className="text-[var(--text-secondary)] flex-shrink-0" />
                    <input
                        ref={inputRef}
                        role="combobox"
                        aria-label={label}
                        aria-expanded={true}
                        aria-controls={listId}
                        aria-activedescendant={filtered.length ? `${listId}-${highlight}` : undefined}
                        aria-autocomplete="list"
                        value={query}
                        onChange={e => { setQuery(e.target.value); setCursor(0); }}
                        onKeyDown={onKeyDown}
                        placeholder={t('automation_library.search', 'Search automations and building blocks')}
                        className="min-w-0 flex-1 bg-transparent outline-none text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]"
                    />
                    <span className="text-xs font-mono text-[var(--text-secondary)] border border-[var(--border-default)] rounded px-1.5 py-0.5">
                        ESC
                    </span>
                </div>
                <div id={listId} role="listbox" aria-label={label} className="max-h-[60vh] overflow-y-auto p-1.5">
                    {filtered.length === 0 && (
                        <div role="option" aria-disabled="true" aria-selected="false" className="px-4 py-6 text-center text-sm [overflow-wrap:anywhere] text-[var(--text-secondary)]">
                            {t('studio_misc.quick.no_match', 'No automations match "{query}".', { query })}
                        </div>
                    )}
                    {filtered.map((it, i) => {
                        const isAuto = it.kind === 'automation';
                        const isSelected = i === highlight;
                        return (
                            <button
                                type="button"
                                role="option"
                                tabIndex={-1}
                                id={`${listId}-${i}`}
                                aria-selected={isSelected}
                                key={`${it.kind}:${it.id || ''}:${i}`}
                                ref={isSelected ? selectedRef : undefined}
                                onClick={() => onPick(it)}
                                onMouseMove={() => { if (!isSelected) setCursor(i); }}
                                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left transition ${
                                    isSelected
                                        ? 'bg-[var(--bg-tertiary)] text-[var(--text-primary)]'
                                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)]'
                                }`}
                            >
                                {isAuto
                                    ? <Workflow size={17} aria-hidden="true" className="text-[var(--type-trigger)] flex-shrink-0" />
                                    : <Package size={17} aria-hidden="true" className="text-[var(--text-secondary)] flex-shrink-0" />}
                                <div className="flex-1 min-w-0">
                                    <div className="text-sm truncate">{it.title || t('studio_misc.quick.untitled', 'Untitled')}</div>
                                    {it.subtitle && (
                                        <div className="text-xs text-[var(--text-secondary)] truncate">{it.subtitle}</div>
                                    )}
                                </div>
                                <span className="hidden sm:inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] shrink-0">
                                    {it.kindLabel}
                                    <CornerDownLeft size={14} aria-hidden="true" className={isSelected ? '' : 'invisible'} />
                                </span>
                            </button>
                        );
                    })}
                </div>
                <div className="px-4 py-2 border-t border-[var(--border-default)] flex items-center gap-3 text-xs text-[var(--text-secondary)]">
                    <span><kbd className="font-mono">↑↓</kbd> {t('studio_misc.quick.navigate', 'navigate')}</span>
                    <span><kbd className="font-mono">⏎</kbd> {t('studio_misc.quick.open', 'open')}</span>
                    <span className="ml-auto">{t('studio_misc.quick.n_of_total', '{n} of {total}', { n: filtered.length, total: items.length })}</span>
                </div>
            </div>
        </Modal>
    );
}
