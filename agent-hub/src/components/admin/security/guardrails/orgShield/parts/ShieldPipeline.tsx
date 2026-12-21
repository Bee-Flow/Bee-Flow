import { ChevronRight } from 'lucide-react';
import React, { useCallback, useId, useRef } from 'react';
import type { KeyboardEvent } from 'react';

import { Select } from '@/ui/fields';
import { cx, FOCUS_RING_INSET, TEXT_SM, TEXT_XS } from '@/ui/cx';
import type { StripItem } from '../orgShieldStrip';
import { SHIELD_ROW } from '../shieldLayout';

/**
 * The Privacy Shield's navigation: a path, not a tab bar.
 *
 *   [Overview]  1 What we look for › 2 Your own data › 3 When we find something › 4 Leaving your org  [What happened]
 *
 * Overview and What happened sit outside the four setting groups. At
 * phone widths one picker preserves space for the settings and save bar.
 *
 * ── Accessibility ─────────────────────────────────────────────────────────
 * Visually a path; semantically the tablist it replaced. The destinations
 * are `role="tab"` with arrow-key navigation per the ARIA Authoring
 * Practices. The step numbers and the chevrons are decoration and hidden
 * from assistive tech, so a tab's name is its label followed by its read-out.
 *
 * Each item carries a `summary`: the value it currently holds, so the strip
 * doubles as a read-out. A summary may be toned `warn` to say "this step is
 * where your problem is".
 */

interface TabProps {
    item: StripItem;
    selected: boolean;
    baseId: string;
    panelId: string;
    onChange: (id: string) => void;
    onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => void;
    buttonRef: (el: HTMLButtonElement | null) => void;
}

function tabClass(item: StripItem, selected: boolean): string {
    // On laptops with two sidebars, let the label wrap and use two
    // columns for the numbered steps. Their order stays the tab order.
    const base = cx('flex flex-col justify-center gap-0.5 py-1.5 px-3 rounded-[var(--ui-radius-sm)] text-left transition-colors disabled:opacity-40 disabled:cursor-not-allowed', FOCUS_RING_INSET);
    // Standalone pills share the first row between them once the path
    // has moved to a row of its own (see the narrow layout below).
    const shape = item.inPipeline ? 'flex-1 min-w-0' : 'shrink-0 border @max-[939px]/strip:flex-1';
    let look: string;
    if (selected) look = 'bg-[var(--ui-bg-selected)] text-[var(--ui-text)] border-[var(--ui-border-strong)]';
    else if (item.inPipeline) look = 'bg-transparent text-[var(--ui-text-muted)]';
    else look = 'bg-[var(--ui-bg-surface)] text-[var(--ui-text-muted)] border-[var(--ui-border)]';
    if (selected && item.inPipeline) look += ' ring-1 ring-inset ring-[var(--ui-border-strong)]';
    const hover = selected ? '' : 'enabled:hover:bg-[var(--ui-bg-hover)] enabled:hover:text-[var(--ui-text)]';
    return [base, shape, look, hover].filter(Boolean).join(' ');
}

function summaryClass(item: StripItem, selected: boolean): string {
    // On a step the read-out takes the width the label left it (`w-0
    // min-w-full` keeps it out of the step's minimum width) and ellipsises;
    // a standalone pill is sized to fit both lines.
    const indent = item.inPipeline ? 'pl-[22px] w-0 min-w-full' : 'pl-[19px]';
    let tone = 'text-[var(--ui-text-subtle)]';
    if (item.summaryTone === 'warn') tone = 'text-[var(--warning-ink)]';
    else if (selected) tone = 'text-[var(--ui-text-muted)]';
    return cx('truncate', TEXT_XS, indent, tone);
}

/**
 * One destination on the strip.
 *
 * Hoisted OUT of ShieldPipeline deliberately. Declared inside it, this is a
 * brand-new component type on every render, so React unmounts and remounts
 * every button whenever anything changes — which silently breaks the
 * arrow-key navigation below: `onChange` re-renders, the focused button is
 * replaced by a fresh node, and focus falls back to the body mid-traversal.
 */
function Tab({
    item, selected, baseId, panelId, onChange, onKeyDown, buttonRef,
}: TabProps) {
    return (
        <button
            ref={buttonRef}
            id={`${baseId}-tab-${item.id}`}
            role="tab"
            type="button"
            aria-selected={selected}
            aria-controls={panelId}
            tabIndex={selected ? 0 : -1}
            disabled={item.disabled}
            onClick={() => onChange(item.id)}
            onKeyDown={onKeyDown}
            className={tabClass(item, selected)}
        >
            <span className={cx('flex items-center gap-1.5 font-medium whitespace-normal', TEXT_SM, selected && 'font-semibold')}>
                {item.step ? (
                    <span
                        aria-hidden="true"
                        className={cx(
                            'size-4 rounded-full grid place-items-center shrink-0 font-semibold tabular-nums',
                            TEXT_XS,
                            selected ? 'bg-[var(--ui-primary)] text-[var(--ui-on-primary)]' : 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)] border border-[var(--ui-border)]',
                        )}
                    >
                        {item.step}
                    </span>
                ) : (
                    <item.Icon className="size-3.5 shrink-0" aria-hidden="true" />
                )}
                {item.label}
            </span>
            {item.summary && (
                <span className={summaryClass(item, selected)} title={item.summary}>{item.summary}</span>
            )}
        </button>
    );
}

function Chevron() {
    return (
        <span aria-hidden="true" className="grid place-items-center shrink-0 text-[var(--ui-text-subtle)] @max-[799px]/strip:hidden">
            <ChevronRight className="size-3.5" aria-hidden="true" />
        </span>
    );
}

const NEXT_INDEX: Record<string, (pos: number, n: number) => number> = {
    ArrowLeft: (pos, n) => (pos - 1 + n) % n,
    ArrowRight: (pos, n) => (pos + 1) % n,
    Home: () => 0,
    End: (_pos, n) => n - 1,
};

function ShieldPipeline({
    items, value, onChange, ariaLabel, compact = false,
}: {
    items: StripItem[];
    value: string;
    onChange: (id: string) => void;
    ariaLabel: string;
    compact?: boolean;
}) {
    const baseId = useId();
    const refs = useRef<Record<string, HTMLButtonElement | null>>({});

    const handleKeyDown = useCallback((e: KeyboardEvent<HTMLButtonElement>) => {
        const move = NEXT_INDEX[e.key];
        const enabled = items.filter(it => !it.disabled);
        if (!move || enabled.length === 0) return;
        e.preventDefault();
        const pos = enabled.findIndex(it => it.id === value);
        const target = enabled[move(pos, enabled.length)];
        onChange(target.id);
        refs.current[target.id]?.focus();
    }, [items, value, onChange]);

    if (compact) {
        return (
            <div className="px-3 pb-2">
                <Select aria-label={ariaLabel} value={value} onChange={event => onChange(event.target.value)} wrapperClassName="w-full">
                    {items.map(item => (
                        <option key={item.id} value={item.id} disabled={item.disabled}>
                            {item.step ? `${item.step}. ${item.label}` : item.label}
                        </option>
                    ))}
                </Select>
            </div>
        );
    }

    // One factory, so the call sites below cannot drift into passing
    // different prop sets to the same button.
    const tab = (item: StripItem) => (
        <Tab
            key={item.id}
            item={item}
            selected={item.id === value}
            baseId={baseId}
            panelId="org-shield-panel"
            onChange={onChange}
            onKeyDown={handleKeyDown}
            buttonRef={(el) => { refs.current[item.id] = el; }}
        />
    );
    const stages = items.filter(it => it.inPipeline);

    return (
        // The container the strip measures itself against: the settings nav
        // sits beside it, so the viewport says little about its room.
        <div className={`@container/strip px-6 pb-2.5 [@media(max-height:780px)]:pb-2 ${SHIELD_ROW}`}>
        <div
            role="tablist"
            aria-label={ariaLabel}
            aria-orientation="horizontal"
            // Put the path under the two main tabs when space is limited.
            className="flex items-stretch gap-2 pt-1 -mt-1 overflow-x-auto @max-[939px]/strip:flex-wrap"
        >
            {items.filter(it => it.id === 'overview').map(tab)}

            <div className="flex-1 flex items-stretch gap-0.5 p-0.5 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] border border-[var(--ui-border)] @max-[939px]/strip:order-last @max-[939px]/strip:basis-full @max-[799px]/strip:grid @max-[799px]/strip:grid-cols-2">
                {stages.map((item, i) => (
                    <React.Fragment key={item.id}>
                        {i > 0 && <Chevron />}
                        {tab(item)}
                    </React.Fragment>
                ))}
            </div>

            {items.filter(it => !it.inPipeline && it.id !== 'overview').map(tab)}
        </div>
        </div>
    );
}

export default ShieldPipeline;
