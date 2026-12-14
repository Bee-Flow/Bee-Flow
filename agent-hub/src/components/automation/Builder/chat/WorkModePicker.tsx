import { Check, ChevronDown, Hammer, Hand, ListChecks, MessageCircleQuestion, MessageSquareText } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import { useEffect, useRef, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { isPlanStatusInProgress } from './planBuild';
import { WORK_MODE_SHORTCUT_LABEL } from './workModeShortcut';

export interface WorkMode {
    id: string;
    Icon: LucideIcon;
    key: string;
    label: string;
    description: string;
}

interface Props {
    value?: string;
    onChange: (id: string) => void;
    disabled?: boolean;
    alwaysPlanLarge?: boolean;
    onAlwaysPlanLargeChange?: ((value: boolean) => void) | null;
    anchor?: 'self' | 'composer';
    planStatus?: string | null;
    planVersion?: number | string | null;
    /** The modes on offer, in menu order. Default: the automations modes. */
    modes?: readonly WorkMode[];
    /** i18n prefix of the mode labels (`<prefix>.<key>` and `<prefix>.<key>_hint`). */
    keyPrefix?: string;
    /** One sentence above the modes about where the assistant's changes land; the caller decides whether it applies. */
    note?: string | null;
}

// Plain words (owner, 2026-11-04): the menu answers "How should I work?", and
// each mode says what the assistant will do, not how it is implemented. The
// ids are what is stored and sent; only `key` (the i18n key) and the words changed.
// 'describe' comes first: the mode for someone who only knows what should happen
// (recommended on an empty draft, and where a Studio "Describe it" brief starts).
export const WORK_MODES: WorkMode[] = [
    { id: 'describe', Icon: MessageSquareText, key: 'describe', label: 'Describe it', description: 'Tell me what should happen, in your own words. I ask a few questions, write a plan, build it, test it and hand it over.' },
    { id: 'discuss', Icon: MessageCircleQuestion, key: 'advise', label: 'Just advise', description: 'Answers and gives advice. Leaves the automation as it is.' },
    { id: 'approve', Icon: Hand, key: 'show_first', label: 'Show me before changing', description: 'Shows each change first. You decide whether to make it.' },
    { id: 'plan', Icon: ListChecks, key: 'ask_plan', label: 'Ask, plan, then build', description: 'Asks a few questions, writes a plan in plain words, and builds after your OK.' },
    { id: 'build', Icon: Hammer, key: 'right_away', label: 'Change it right away', description: 'Changes the steps straight away. You can undo that. A table it creates stays.' },
];

// `planStatus` / `planVersion` describe the plan the builder is working through.
// While it is open (building, or paused for an answer) the trigger says so
// instead of the user's own mode, because every follow-up continues that plan;
// the chosen mode applies again once the plan is built.
//
// `anchor` says what the menu is positioned against. 'self' (default): the
// picker's own box, for a picker standing alone. 'composer': the nearest
// positioned ancestor, which in the chat is the composer box. The picker sits in
// that box's toolbar, a few dozen pixels from its left edge, so a 320px menu
// hung off the button spilled past the right edge of a 240-360px side panel;
// anchored to the composer it takes the composer's width.
export default function WorkModePicker({ value = 'approve', onChange, disabled = false, alwaysPlanLarge = true, onAlwaysPlanLargeChange = null, anchor = 'self', planStatus = /** @type {string | null} */ (null), planVersion = /** @type {number | string | null} */ (null), modes = WORK_MODES, keyPrefix = 'automations.assistant.mode', note = null }: Props) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
        const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
        document.addEventListener('mousedown', close);
        document.addEventListener('keydown', escape);
        return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', escape); };
    }, []);
    // Opening moves focus to the checked mode, so the arrow keys have somewhere to start.
    useEffect(() => {
        if (open) (menuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]') || menuRef.current?.querySelector<HTMLElement>('[role="menuitemradio"]'))?.focus();
    }, [open]);
    const closeToTrigger = () => { setOpen(false); triggerRef.current?.focus(); };
    const onMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeToTrigger(); return; }
        if (e.key === 'Tab') { setOpen(false); return; }
        const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') || [])];
        const at = items.indexOf(document.activeElement as HTMLElement);
        const to = e.key === 'ArrowDown' ? (at + 1) % items.length
            : e.key === 'ArrowUp' ? (at <= 0 ? items.length - 1 : at - 1)
                : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : -1;
        if (to < 0 || !items.length) return;
        e.preventDefault();
        items[to].focus();
    };
    const selected = modes.find((m: WorkMode) => m.id === value) || modes.find((m: WorkMode) => m.id === 'approve') || modes[0];
    const buildingPlan = isPlanStatusInProgress(planStatus);
    const triggerLabel = buildingPlan ? t('automations.assistant.mode.building_plan', 'Building plan v{version}', { version: planVersion ?? '' }) : t(`${keyPrefix}.${selected.key}`, selected.label);
    const TriggerIcon = buildingPlan ? Hammer : selected.Icon;
    return <div ref={ref} className={`min-w-0 ${anchor === 'composer' ? '' : 'relative'}`}>
        <button ref={triggerRef} type="button" disabled={disabled} aria-haspopup="menu" aria-expanded={open} aria-keyshortcuts="Alt+M" onClick={() => setOpen(!open)}
            onKeyDown={(e: React.KeyboardEvent<HTMLButtonElement>) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true); } }}
            title={triggerLabel}
            className={`flex items-center gap-2 min-w-0 max-w-full rounded-lg px-2.5 py-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-50 ${anchor === 'composer' ? 'w-full border border-[var(--border-default)] bg-[var(--bg-card)]' : ''}`}>
            <TriggerIcon size={13} className="shrink-0" /><span className="truncate text-left flex-1">{triggerLabel}</span><ChevronDown size={11} className="shrink-0" />
        </button>
        {open && <div ref={menuRef} role="menu" aria-label={t('automations.assistant.how_to_work', 'How should I work?')} onKeyDown={onMenuKeyDown}
            className={`absolute bottom-full mb-2 z-50 max-h-[min(60vh,28rem)] overflow-y-auto overscroll-contain rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] p-1.5 shadow-lg ${anchor === 'composer' ? 'inset-x-0 max-w-full' : 'left-0 w-[min(320px,calc(100vw-48px))] max-w-[calc(100cqw-24px)]'}`}>
            <div className="flex justify-between p-2 text-xs text-[var(--text-tertiary)]"><span>{t('automations.assistant.how_to_work', 'How should I work?')}</span><kbd title={t('automations.assistant.work_mode_shortcut', 'Alt+M switches the work mode')} className="font-sans">{WORK_MODE_SHORTCUT_LABEL}</kbd></div>
            {buildingPlan && <p className="px-2 pb-2 text-xs leading-4 text-[var(--text-tertiary)]">{t('automations.assistant.mode.building_plan_hint', 'Follow-up messages continue this plan. Your own work mode applies again when it is done.')}</p>}
            {note && <p data-testid="work-mode-note" className="px-2 pb-2 text-xs leading-4 text-[var(--text-tertiary)]">{note}</p>}
            {modes.map((m: WorkMode) => <button key={m.id} type="button" role="menuitemradio" aria-checked={value === m.id}
                onClick={() => { onChange(m.id); closeToTrigger(); }} className={`flex w-full gap-2.5 rounded-lg p-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--type-ai)] ${value === m.id ? 'bg-[var(--bg-tertiary)]' : 'hover:bg-[var(--bg-tertiary)]'}`}>
                <m.Icon size={15} className="mt-0.5 shrink-0 text-[var(--text-secondary)]" />
                <span className="min-w-0 flex-1"><span className="block text-xs font-medium text-[var(--text-primary)]">{t(`${keyPrefix}.${m.key}`, m.label)}</span><span className="block mt-0.5 text-xs leading-4 text-[var(--text-tertiary)]">{t(`${keyPrefix}.${m.key}_hint`, m.description)}</span></span>
                {value === m.id && <Check size={13} className="shrink-0 mt-0.5" />}
            </button>)}
            {onAlwaysPlanLargeChange && <label className="flex items-center gap-2 border-t border-[var(--border-default)] mt-1 p-2 text-xs text-[var(--text-secondary)]"><span className="flex-1">{t('automations.assistant.check_big_changes', 'Check with me for big changes')}</span><input type="checkbox" checked={alwaysPlanLarge} onChange={(e: React.ChangeEvent<HTMLInputElement>) => onAlwaysPlanLargeChange(e.target.checked)} /></label>}
        </div>}
    </div>;
}
