/**
 * The Work-mode controls that sit in the composer toolbar: when it runs,
 * whether it repeats, and who runs it.
 *
 * Shape borrowed from what works elsewhere — Claude's "Select mode" sheet and
 * ChatGPT Work's chip row — because the useful bit is the same in both: the
 * decision is a couple of taps on a short list of sensible defaults, not a
 * form. Three chips, each opening a single-choice sheet, everything on Bee
 * Flow's own tokens.
 */
import { Clock, Repeat, Bot, Check, ChevronDown, Mail } from 'lucide-react';
import React, { useLayoutEffect, useRef, useState } from 'react';
import useOutsideDismiss from '../../hooks/useOutsideDismiss';
import useTranslation from '../../hooks/useTranslation';
import Modal from '../shared/Modal';
import MailTriggerPanel, { MailAccessNotice, useMailAccess } from './MailTriggerPanel';
import { defaultMailTrigger, describeMailTrigger, mailOptionHint } from './mailTrigger';
import {
    WHEN_PRESETS, COWORK_REPEAT_OPTIONS,
    resolveWhen, describeMoment, repeatLabel,
    toDateInput, toTimeInput,
} from './coworkSchedule';
import type { LucideIcon } from 'lucide-react';
import type { CoworkAgent, MailTrigger, WhenPresetId, WhenState } from '../../api/cowork.types';

type SheetName = 'when' | 'repeat' | 'agent';

interface SheetProps {
    open: boolean;
    onClose: () => void;
    title: string;
    subtitle?: string;
    isMobile: boolean;
    children?: React.ReactNode;
    anchorClassName?: string;
}

interface SheetOptionProps {
    selected: boolean;
    icon?: LucideIcon;
    label: string;
    hint?: string | null;
    onClick: () => void;
}

interface ChipProps {
    icon: LucideIcon;
    label: React.ReactNode;
    active: boolean;
    onClick: () => void;
    testId: string;
}

interface CoworkOptionsBarProps {
    when: WhenState;
    onWhenChange: (when: WhenState) => void;
    repeatInterval: string;
    onRepeatChange: (value: string) => void;
    agentId: string;
    onAgentChange: (id: string) => void;
    agents?: CoworkAgent[];
    isMobile?: boolean;
    /** Set while the item starts on a new email instead of on a clock. */
    mailTrigger?: MailTrigger | null;
    onMailTriggerChange?: (trigger: MailTrigger | null) => void;
}

// ── Sheet: a popover on desktop, a bottom sheet on phones ───────────────
function Sheet({ open, onClose, title, subtitle, isMobile, children, anchorClassName = '' }: SheetProps) {
    const ref = useRef<HTMLDivElement>(null);
    // Which way the popover opens. Above the chip is right in the chat
    // composer (it sits at the bottom of the screen); on the Cowork page the
    // composer is near the top, where opening upward runs the panel straight
    // off the viewport. Measure once per open and flip when there's no room.
    const [dropDown, setDropDown] = useState(false);

    // Desktop only: the mobile sheet goes through Modal below, which already
    // owns its own backdrop-click and Escape handling.
    useOutsideDismiss(ref, onClose, { enabled: open && !isMobile, defer: false });

    useLayoutEffect(() => {
        if (!open || isMobile) { setDropDown(false); return; }
        const el = ref.current;
        if (!el) return;
        // Read where the upward placement actually landed; a clipped top edge
        // is the signal to drop below instead.
        setDropDown(el.getBoundingClientRect().top < 8);
    }, [open, isMobile]);

    if (!open) return null;

    const body = (
        <>
            {isMobile && (
                <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-default)]" />
            )}
            <div className={isMobile ? 'text-center mb-3' : 'px-2 pt-1 pb-2'}>
                <div className="text-[13px] font-semibold text-[var(--text-primary)]">{title}</div>
                {subtitle && (
                    <div className="text-[11.5px] mt-0.5 text-[var(--text-tertiary)]">{subtitle}</div>
                )}
            </div>
            {children}
        </>
    );

    if (isMobile) {
        return (
            <Modal open onClose={onClose} variant="bare" size="auto" placement="bottom" zIndex={1100} label={title}>
                <div
                    className="rounded-t-3xl border-t p-4 pb-6 shadow-2xl max-h-[85vh] overflow-y-auto custom-scrollbar [background:var(--bg-primary)] [border-color:var(--border-default)]!"
                >
                    {body}
                </div>
            </Modal>
        );
    }

    return (
        <div
            ref={ref}
            role="dialog"
            aria-label={title}
            className={`absolute ${dropDown ? 'top-full mt-2' : 'bottom-full mb-2'} z-[1100] w-[280px] max-w-[calc(100vw-2rem)] max-h-[70vh] overflow-y-auto custom-scrollbar rounded-2xl border p-2 shadow-xl ${anchorClassName} [background:var(--bg-primary)] [border-color:var(--border-default)]`}
        >
            {body}
        </div>
    );
}

function SheetOption({ selected, icon: Icon, label, hint, onClick }: SheetOptionProps) {
    return (
        <button
            type="button"
            onClick={onClick}
            role="option"
            aria-selected={selected}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-colors hover:bg-[var(--bg-secondary)]"
            // Selection is carried by weight + a tinted ground + the check,
            // NOT by recolouring the label to the accent: an org whose accent
            // is a pale grey would render the chosen row FAINTER than the
            // others, which reads as disabled. The accent stays on the check.
            style={selected ? { background: 'color-mix(in srgb, var(--accent-primary) 10%, transparent)' } : undefined}
        >
            {Icon && (
                <Icon
                    className="w-4 h-4 flex-shrink-0"
                    style={{ color: selected ? 'var(--text-primary)' : 'var(--text-tertiary)' }}
                />
            )}
            <span className="flex-1 min-w-0">
                <span
                    className={`block text-[13px] truncate ${selected ? 'font-semibold' : 'font-medium'} text-[var(--text-primary)]`}
                >
                    {label}
                </span>
                {hint && (
                    <span className="block text-[11px] truncate text-[var(--text-tertiary)]">{hint}</span>
                )}
            </span>
            {selected && <Check className="w-4 h-4 flex-shrink-0 text-[var(--text-primary)]" strokeWidth={2.5} />}
        </button>
    );
}

function Chip({ icon: Icon, label, active, onClick, testId }: ChipProps) {
    return (
        <button
            type="button"
            onClick={onClick}
            data-testid={testId}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border text-[11.5px] transition-colors max-w-[190px] ${active ? 'font-semibold' : 'font-medium'}`}
            // Same reasoning as SheetOption: the accent tints the ground and
            // the border, the label stays on --text-primary so a pale org
            // accent can't make a set chip read as the faded one.
            style={{
                borderColor: active ? 'color-mix(in srgb, var(--accent-primary) 45%, transparent)' : 'var(--border-subtle)',
                background: active ? 'color-mix(in srgb, var(--accent-primary) 10%, transparent)' : 'var(--bg-secondary)',
                color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
            }}
        >
            <Icon className="w-3.5 h-3.5 flex-shrink-0" />
            <span className="truncate">{label}</span>
            <ChevronDown className="w-3 h-3 flex-shrink-0 opacity-60" />
        </button>
    );
}

interface RepeatChipProps {
    open: boolean;
    onToggle: () => void;
    onClose: () => void;
    isMobile: boolean;
    repeatInterval: string;
    onRepeatChange: (value: string) => void;
    mailTrigger: MailTrigger | null;
    onMailTriggerChange?: (trigger: MailTrigger | null) => void;
    canOfferMailTrigger: boolean;
}

/** With two accounts, present two explicit choices. Never pick an account before the check has finished. */
function MailOptions({ choose }: { choose: (trigger: MailTrigger) => void }) {
    const { t } = useTranslation();
    const access = useMailAccess(null);
    if (!access.providers.length) return <MailAccessNotice access={access} />;
    return <div role="listbox" aria-label={t('cowork.mail_trigger.provider_aria', 'Mail app')}>
        {access.providers.map(provider => {
            const next = defaultMailTrigger(provider);
            const single = access.providers.length === 1;
            return <SheetOption key={provider} selected={false} icon={Mail}
                label={single ? t('cowork.mail_trigger.option', 'When a new email arrives…') : describeMailTrigger(next, t)}
                hint={single ? mailOptionHint(access.providers, t) : null} onClick={() => choose(next)} />;
        })}
    </div>;
}

/** "How often?": the repeat chip and its sheet, which also hosts the new-email trigger. */
function RepeatChip({ open, onToggle, onClose, isMobile, repeatInterval, onRepeatChange, mailTrigger, onMailTriggerChange, canOfferMailTrigger }: RepeatChipProps) {
    const { t } = useTranslation();
    return (
        <div className="relative">
            <Chip
                icon={Repeat}
                label={mailTrigger ? describeMailTrigger(mailTrigger, t) : repeatLabel(repeatInterval, t)}
                active={!!repeatInterval || !!mailTrigger}
                onClick={() => onToggle()}
                testId="cowork-repeat-chip"
            />
            <Sheet
                open={open}
                onClose={onClose}
                isMobile={isMobile}
                title={t('cowork.repeat.sheet_title', 'How often?')}
                subtitle={t('cowork.repeat.sheet_subtitle', 'Repeating work keeps running until you pause it.')}
            >
                <div role="listbox" aria-label={t('cowork.repeat.list_aria', 'Repeat')}>
                    {COWORK_REPEAT_OPTIONS.map(o => (
                        <SheetOption
                            key={o.value || 'once'}
                            selected={!mailTrigger && (repeatInterval || '') === o.value}
                            label={t(o.labelKey, o.label)}
                            onClick={() => { onMailTriggerChange?.(null); onRepeatChange(o.value); onClose(); }}
                        />
                    ))}
                </div>
                {open && canOfferMailTrigger && onMailTriggerChange && (mailTrigger
                    ? <MailTriggerPanel value={mailTrigger} onChange={onMailTriggerChange} />
                    : <MailOptions choose={onMailTriggerChange} />)}
            </Sheet>
        </div>
    );
}

export default function CoworkOptionsBar({
    when, onWhenChange,          // { presetId, date, time }
    repeatInterval, onRepeatChange,
    agentId, onAgentChange,
    agents = [],
    isMobile = false,
    mailTrigger = null,
    onMailTriggerChange,
}: CoworkOptionsBarProps) {
    const { t } = useTranslation();
    const [openSheet, setOpenSheet] = useState<SheetName | null>(null); // 'when' | 'repeat' | 'agent'
    const close = () => setOpenSheet(null);

    const preset = WHEN_PRESETS.find(p => p.id === when.presetId) || WHEN_PRESETS[0];
    const resolved = resolveWhen(when.presetId, when);
    const whenLabel = when.presetId === 'now'
        ? t('cowork.when.chip_now', 'Now')
        : (resolved ? describeMoment(resolved, { t }) : t('cowork.when.chip_pick', 'Pick a moment'));
    const selectedAgent = agents.find(a => a.id === agentId) || null;

    const pickPreset = (id: WhenPresetId) => {
        if (id === 'custom') {
            // Seed the custom inputs from whatever is currently selected so the
            // date/time fields never open empty.
            const seed = resolved || resolveWhen('in_1h');
            onWhenChange({ presetId: 'custom', date: when.date || toDateInput(seed), time: when.time || toTimeInput(seed) });
            return; // keep the sheet open — the inputs live in it
        }
        onWhenChange({ ...when, presetId: id });
        close();
    };

    // "When a new email arrives" needs an agent to do the work, so it is only offered with one.
    const canOfferMailTrigger = !!agentId && !!onMailTriggerChange;

    return (
        <div className="flex items-center gap-1.5 flex-wrap" data-tour="cowork-options">
            {/* When: a mail trigger has no clock, so the picker goes away. */}
            {!mailTrigger && (
            <div className="relative">
                <Chip
                    icon={Clock}
                    label={whenLabel}
                    active={when.presetId !== 'now'}
                    onClick={() => setOpenSheet(openSheet === 'when' ? null : 'when')}
                    testId="cowork-when-chip"
                />
                <Sheet
                    open={openSheet === 'when'}
                    onClose={close}
                    isMobile={isMobile}
                    title={t('cowork.when.sheet_title', 'When should this run?')}
                    subtitle={t('cowork.when.sheet_subtitle', 'Bee Flow delivers the result to your notifications.')}
                >
                    <div role="listbox" aria-label={t('cowork.when.list_aria', 'When')}>
                        {WHEN_PRESETS.map(p => (
                            <SheetOption
                                key={p.id}
                                selected={p.id === preset.id}
                                label={t(p.labelKey, p.label)}
                                // Only the "now" preset has a hint that is copy;
                                // the others are wall-clock times.
                                hint={p.hintKey ? t(p.hintKey, p.hint) : p.hint}
                                onClick={() => pickPreset(p.id)}
                            />
                        ))}
                    </div>
                    {when.presetId === 'custom' && (
                        <div className="grid grid-cols-2 gap-2 px-3 pt-2 pb-1">
                            <input
                                type="date"
                                value={when.date}
                                onChange={(e: React.ChangeEvent<HTMLInputElement>) => onWhenChange({ ...when, presetId: 'custom', date: e.target.value })}
                                aria-label={t('cowork.when.date_aria', 'Date')}
                                data-testid="cowork-when-date"
                                className="px-2.5 py-2 rounded-lg border bg-[var(--bg-card)] text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--accent-primary)] [border-color:var(--border-subtle)]!"
                            />
                            <input
                                type="time"
                                value={when.time}
                                onChange={(e: React.ChangeEvent<HTMLInputElement>) => onWhenChange({ ...when, presetId: 'custom', time: e.target.value })}
                                aria-label={t('cowork.when.time_aria', 'Time')}
                                data-testid="cowork-when-time"
                                className="px-2.5 py-2 rounded-lg border bg-[var(--bg-card)] text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--accent-primary)] [border-color:var(--border-subtle)]!"
                            />
                        </div>
                    )}
                </Sheet>
            </div>
            )}

            {/* Repeat */}
            <RepeatChip
                open={openSheet === 'repeat'}
                onToggle={() => setOpenSheet(openSheet === 'repeat' ? null : 'repeat')}
                onClose={close}
                isMobile={isMobile}
                repeatInterval={repeatInterval}
                onRepeatChange={onRepeatChange}
                mailTrigger={mailTrigger}
                onMailTriggerChange={onMailTriggerChange}
                canOfferMailTrigger={canOfferMailTrigger}
            />

            {/* Run as agent — only when the account actually has agents to pick */}
            {agents.length > 0 && (
                <div className="relative">
                    <Chip
                        icon={Bot}
                        label={selectedAgent ? selectedAgent.name : t('cowork.agent.none', 'No agent')}
                        active={!!selectedAgent}
                        onClick={() => setOpenSheet(openSheet === 'agent' ? null : 'agent')}
                        testId="cowork-agent-chip"
                    />
                    <Sheet
                        open={openSheet === 'agent'}
                        onClose={close}
                        isMobile={isMobile}
                        title={t('cowork.agent.sheet_title', 'Who does the work?')}
                        subtitle={t('cowork.agent.sheet_hint', 'An agent brings its own skills, knowledge and connected apps.')}
                    >
                        <div role="listbox" aria-label={t('cowork.agent.list_aria', 'Run as agent')} className="max-h-[260px] overflow-y-auto custom-scrollbar">
                            <SheetOption
                                selected={!agentId}
                                label={t('cowork.agent.none', 'No agent')}
                                hint={t('cowork.agent.none_hint', 'Runs as a plain prompt')}
                                onClick={() => { onAgentChange(''); close(); }}
                            />
                            {agents.map(a => (
                                <SheetOption
                                    key={a.id}
                                    selected={agentId === a.id}
                                    label={a.name || t('cowork.agent.untitled', 'Untitled agent')}
                                    hint={a.description || null}
                                    onClick={() => { onAgentChange(a.id); close(); }}
                                />
                            ))}
                        </div>
                    </Sheet>
                </div>
            )}
        </div>
    );
}
