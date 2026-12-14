import { AlertCircle, AlertTriangle, ArrowDown, ArrowUp, Check, CornerDownLeft, Search, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { modKeyLabel } from '@/utils/platform';
import StepGlyph from '../ndv/StepGlyph';
import { buildStepLabelMap, humanizeIssueText, humanizeToolName } from './displayHelpers';
import type { RunByStep, RunRow } from './diagramPaneTypes';
import { nodeTypeLabel } from './nodeDefs';
import { STATUS_BADGE } from './nodeTypeColors';
import type { StepIssues } from './nodes/nodeProps';
import { isSimulatedWrite } from './simulatedStep';
import type { FlowDefinition, FlowStep } from './types';

interface Props {
    definition: FlowDefinition;
    stepNumberById: Map<string, number | string>;
    runByStep: RunByStep;
    issuesByStep: Map<string, StepIssues>;
    onFocusStep: (id: string) => void;
}

function normalize(text: string) {
    return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

function visibleSteps(def: FlowDefinition) {
    const byId = new Map<string, FlowStep>();
    for (const step of [def.trigger, ...def.triggers || []]) {
        if (step?.id) byId.set(step.id, { ...step, type: 'trigger' });
    }
    for (const step of def.steps || []) {
        if (!step?.id || step.type === 'note') continue;
        // Older app actions stored the tool reference under action.
        byId.set(step.id, !step.tool && typeof step.action === 'string' ? { ...step, tool: step.action } : step);
    }
    return byId;
}

function statusLabel(status: string, simulated: boolean, t: TranslateFn) {
    if (simulated) return t('automations.card.badge_simulated', 'simulated');
    const badge = STATUS_BADGE[status];
    return badge?.key ? t(badge.key, badge.en) : '';
}

/** Search only visible identifying text. Never index request bodies, run
 * inputs, credentials, or the user's data inside the returned records. */
function indexSteps({ definition, stepNumberById, runByStep, issuesByStep }: Omit<Props, 'onFocusStep'>, t: TranslateFn) {
    const labels = buildStepLabelMap(definition);
    const byId = visibleSteps(definition);
    const rows = [];
    for (const [id, number] of stepNumberById) {
        const step = byId.get(id);
        if (!step) continue;
        const type = nodeTypeLabel(step.type, t);
        const tool = humanizeToolName(step.tool || '');
        const title = step.label || tool || type || id;
        const { statusText, done, failed, attention, issue } = describeStep(step, runByStep.get(id), issuesByStep.get(id), t);
        const description = humanizeIssueText(issue, labels) || [
            tool && tool !== title ? tool : type, statusText,
        ].filter(Boolean).join(' · ');
        const text = normalize([id, step.label, step.appId, step.integrationId, step.app, tool, type, step.type, step.kind, statusText].filter(value => typeof value === 'string').join(' '));
        rows.push({ step, number, title, description, text, failed, attention, done });
    }
    return rows;
}

function describeStep(step: FlowStep, run: RunRow | undefined, issues: StepIssues | undefined, t: TranslateFn) {
    const status = run?.status === 'failed' ? 'error' : run?.status || '';
    const record = issues?.errors[0] || issues?.warnings[0];
    const failed = status === 'error' || !!issues?.errors.length;
    const attention = failed || !!record;
    const simulated = isSimulatedWrite({ status, stepType: step.type, output: run?.output });
    const statusText = statusLabel(status, simulated, t);
    return { statusText, done: status === 'success' && !simulated, failed, attention, issue: record?.message };
}

type Row = ReturnType<typeof indexSteps>[number];

function matches(row: Row, query: string) {
    if (/^#?\d+([.·]\d+)*$/.test(query)) return String(row.number).replaceAll('·', '.') === query.replace(/^#/, '').replaceAll('·', '.');
    return query.split(/\s+/).every(word => row.text.includes(word));
}

function StepOption({ row, id, active, onSelect, onHover }: {
    row: Row; id: string; active: boolean; onSelect: () => void; onHover: () => void;
}) {
    const { t } = useTranslation();
    const Icon = row.failed ? AlertCircle : AlertTriangle;
    return (
        <button
            type="button" tabIndex={-1} id={id} role="option" aria-selected={active} onPointerMove={onHover} onClick={onSelect}
            className="flex w-full items-center gap-2 rounded-lg py-2 text-left pl-1 pr-3 cursor-pointer aria-selected:bg-[var(--bg-tertiary)]"
        >
            <span className="w-7 shrink-0 text-center text-xs tabular-nums text-[var(--text-secondary)]">{row.number}</span>
            <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)]">
                <StepGlyph step={row.step} />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-[13px] font-medium" title={row.title}>{row.title}</span>
                <span className="truncate text-xs text-[var(--text-secondary)]" title={row.description}>{row.description}</span>
            </span>
            {row.attention ? (
                <span className="shrink-0">
                    <Icon size={16} className={row.failed ? 'text-[var(--error)]' : 'text-[var(--warning)]'} />
                    <span className="sr-only">{t('automation_library.find_issues', 'Needs attention')}</span>
                </span>
            ) : row.done && <Check size={16} className="shrink-0 text-[var(--success)]" />}
        </button>
    );
}

function Results({ definition, stepNumberById, runByStep, issuesByStep, onFocusStep, onClose, id }: Props & { id: string; onClose: () => void }) {
    const { t } = useTranslation();
    const [search, setSearch] = useState('');
    const [onlyIssues, setOnlyIssues] = useState(false);
    const [current, setCurrent] = useState(0);
    const input = useRef<HTMLInputElement>(null);
    const rows = useMemo(() => indexSteps({ definition, stepNumberById, runByStep, issuesByStep }, t),
        [definition, stepNumberById, runByStep, issuesByStep, t]);
    const issues = rows.filter(row => row.attention);
    const query = normalize(search);
    const results = (onlyIssues ? issues : rows).filter(row => !query || matches(row, query));
    const selected = Math.min(current, results.length - 1);
    const activeId = selected >= 0 ? `${id}-${selected}` : undefined;
    const label = t('automation_library.find_step', 'Find a step');

    useEffect(() => { input.current?.focus(); }, []);
    useEffect(() => {
        if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
    }, [activeId, search, onlyIssues]);
    const choose = (row: Row) => {
        onClose();
        onFocusStep(row.step.id);
    };
    function navigate(event: KeyboardEvent<HTMLInputElement>) {
        if (!(event.key.toLowerCase() === 'f' && (event.ctrlKey || event.metaKey))) event.stopPropagation();
        if (!results.length || event.nativeEvent.isComposing) return;
        if (event.key === 'Enter') choose(results[selected]);
        else if (event.key === 'ArrowDown') setCurrent((selected + 1) % results.length);
        else if (event.key === 'ArrowUp') setCurrent((selected + results.length - 1) % results.length);
        else return;
        event.preventDefault();
    }
    return (
        <div id={id} role="dialog" aria-label={label}
            className="nodrag nowheel nopan absolute top-full left-0 z-30 mt-2 flex w-[23rem] max-w-[calc(100cqw-2rem)] max-h-[min(31rem,calc(100cqh-5rem),calc(100vh-13rem))] flex-col overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xl">
            <div className="flex items-center gap-2 border-b border-[var(--border-default)] py-2 pl-3.5 pr-2">
                <Search size={16} className="shrink-0 text-[var(--text-secondary)]" />
                <input ref={input} role="combobox" aria-controls={`${id}-list`} aria-expanded aria-autocomplete="list" aria-activedescendant={activeId} aria-label={label}
                    className="w-full min-w-0 bg-transparent text-[13px] placeholder:text-[var(--text-secondary)] outline-none"
                    value={search} onChange={event => { setSearch(event.target.value); setCurrent(0); }}
                    onKeyDown={navigate} placeholder={t('automation_library.find_hint', 'Search by name, app or step number')} />
                <button type="button" className="grid size-7 shrink-0 place-items-center rounded-md hover:bg-[var(--bg-secondary)]"
                    aria-label={t('automation_library.find_close', 'Close search')} onClick={onClose}><X size={15} /></button>
            </div>
            <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs text-[var(--text-secondary)]">
                <span role="status">{t('automation_library.find_count', '{count} of {total}', { count: results.length, total: rows.length })}</span>
                {(issues.length > 0 || onlyIssues) && (
                    <button type="button" aria-pressed={onlyIssues} onClick={() => { setOnlyIssues(!onlyIssues); setCurrent(0); input.current?.focus(); }}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-default)] px-2 py-1 font-medium hover:bg-[var(--bg-secondary)] aria-pressed:bg-[var(--text-primary)] aria-pressed:text-[var(--bg-primary)]">
                        <AlertCircle size={13} /> {t('automation_library.find_issues', 'Needs attention')} · {issues.length}
                    </button>
                )}
            </div>
            <div role="listbox" aria-label={label} id={`${id}-list`} className="min-h-0 overflow-y-auto overscroll-contain px-1.5 pb-1.5">
                {results.map((row, i) => <StepOption key={row.step.id} row={row} id={`${id}-${i}`} active={selected === i}
                    onHover={() => setCurrent(i)} onSelect={() => choose(row)} />)}
            </div>
            {!results.length && <div className="px-4 pb-6 pt-3 text-center text-[13px]">{t('automation_library.find_empty', 'No matching steps')}</div>}
            <div className="flex items-center gap-1 border-t border-[var(--border-default)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                <ArrowUp size={12}/><ArrowDown size={12}/> {t('automation_library.find_move', 'Navigate')}
                <CornerDownLeft size={12} className="ml-3" /> {t('automation_library.find_open', 'Open step')}
            </div>
        </div>
    );
}

export default function StepFinder({ children, ...props }: Props & { children: ReactNode }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const id = useId();
    const root = useRef<HTMLDivElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const close = () => { setOpen(false); trigger.current?.focus({ preventScroll: true }); };
    useEffect(() => {
        const key = (e: globalThis.KeyboardEvent) => {
            if (e.defaultPrevented || (!e.ctrlKey && !e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'f') return;
            if (!(e.target instanceof Element && root.current?.contains(e.target))) {
                if (e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable=true],[role=textbox],[role=dialog]')) return;
                if (document.querySelector('[aria-modal=true]')) return;
            }
            e.preventDefault();
            setOpen(true);
            root.current?.querySelector('input')?.select();
        };
        document.addEventListener('keydown', key);
        return () => document.removeEventListener('keydown', key);
    }, []);
    useEffect(() => {
        if (!open) return;
        const dismiss = (e: globalThis.KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            e.stopPropagation();
            close();
        };
        document.addEventListener('keydown', dismiss, true);
        const outside = (e: Event) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
        document.addEventListener('pointerdown', outside, true);
        document.addEventListener('focusin', outside, true);
        return () => {
            document.removeEventListener('keydown', dismiss, true);
            document.removeEventListener('pointerdown', outside, true);
            document.removeEventListener('focusin', outside, true);
        };
    }, [open]);
    const label = t('automation_library.find_step', 'Find a step');
    return (
        <div ref={root} className="relative">
            <button type="button" ref={trigger} title={label} aria-haspopup="dialog" aria-expanded={open}
                aria-controls={open ? id : undefined} aria-keyshortcuts="Control+f Meta+f" onClick={() => setOpen(!open)}
                className="flex h-[34px] items-center gap-2 whitespace-nowrap rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] shadow-sm transition hover:bg-[var(--bg-secondary)]">
                <Search size={14} /> {children}
                <kbd className="rounded border border-[var(--border-default)] px-1 font-sans text-[11px] text-[var(--text-secondary)] @max-[50rem]/canvas:hidden">{modKeyLabel()} F</kbd>
                <span className="sr-only">{label}</span>
            </button>
            {open && <Results {...props} id={id} onClose={close} />}
        </div>
    );
}
