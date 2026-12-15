import { ArrowUpRight, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatElapsed } from './runFocus';
import { type TRIGGERS, triggersFor } from './stepPalette';
import useTranslation from '@/hooks/useTranslation';
import { exampleBriefs } from '../chat/exampleBriefs';

/** A new automation has two entry points. When the assistant is already
 * docked, only the available manual choices belong on the canvas. */
function triggerCopy(t: ReturnType<typeof useTranslation>['t']): Record<string, [string, string, string]> {
    return {
        manual: [
            t('automation_library.manual', 'Manual'),
            t('automation_library.manual_hint', 'Start a run yourself with a button.'),
            'bg-[var(--trigger-manual)]/12 text-[var(--trigger-manual)]',
        ],
        form: [
            t('automation_library.form', 'Form'),
            t('automation_library.form_hint', 'Start when someone submits a form.'),
            'bg-[var(--trigger-form)]/12 text-[var(--trigger-form)]',
        ],
        schedule: [
            t('automation_library.schedule', 'Schedule'),
            t('automation_library.schedule_hint', 'Run at a set time or repeat at intervals.'),
            'bg-[var(--trigger-schedule)]/12 text-[var(--trigger-schedule)]',
        ],
        webhook: [
            t('automation_library.webhook', 'Webhook'),
            t('automation_library.webhook_hint', 'Receive an HTTP request.'),
            'bg-[var(--type-branch)]/12 text-[var(--type-branch)]',
        ],
        app_event: [
            t('automation_library.app_event', 'App event'),
            t('automation_library.app_event_hint', 'React to activity in a connected app.'),
            'bg-[var(--kind-app)]/12 text-[var(--kind-app)]',
        ],
        agent_call: [
            t('automation_library.agent_call', 'Agent call'),
            t('automation_library.agent_call_hint', 'Let an AI agent start a run from chat.'),
            'bg-[var(--type-ai)]/12 text-[var(--type-ai)]',
        ],
        app_trigger: [
            t('automation_library.studio_app', 'Studio App'),
            t('automation_library.studio_app_hint', 'Start from an action in a Studio App.'),
            'bg-[var(--type-data)]/12 text-[var(--type-data)]',
        ],
    };
}

function elapsedSince(startedAt: number | null | undefined, now: number) {
    return startedAt ? formatElapsed(new Date(startedAt).toISOString(), now) : null;
}

/**
 * "Building · 0:04 · <caption>" — mounted only while the assistant builds, so
 * its clock lives and dies with it; an empty canvas at rest schedules nothing.
 */
function BuildingLine({ caption, startedAt }: { caption?: string | null; startedAt?: number | null }) {
    const { t } = useTranslation();
    const ticking = !!startedAt;
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if (!ticking) return undefined;
        const id = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(id);
    }, [ticking]);
    const elapsed = elapsedSince(startedAt, now);
    return (
        <div
            className="flex items-center gap-2.5 text-[12px] text-[var(--text-secondary)]"
            data-testid="empty-building-line"
            role="status"
        >
            {/* The south banner's pulsing dot: `--accent` marks the live thing
                on the canvas, and before the first card exists the build is it. */}
            <span className="relative flex h-2 w-2 shrink-0">
                <span className="absolute inline-flex h-full w-full rounded-full opacity-60 animate-ping motion-reduce:animate-none bg-[var(--accent)]" />
                <span className="relative inline-flex h-2 w-2 rounded-full [background:var(--accent)] [box-shadow:0_0_0_3px_color-mix(in_srgb,var(--accent)_30%,transparent)]" />
            </span>
            <span className="min-w-0 truncate">
                <b className="text-[var(--text-primary)]">{t('automations.canvas.build_live', 'Building')}</b>
                {elapsed && <span className="text-[var(--text-tertiary)] tabular-nums" data-testid="empty-building-elapsed"> · {elapsed}</span>}
                <span> · </span>
                <span data-testid="empty-building-caption">{caption || t('automations.canvas.build_trigger_next', 'Choosing a trigger…')}</span>
            </span>
        </div>
    );
}

interface DiagramEmptyStateProps {
    catalog?: unknown;
    onRequestOpenPalette?: (() => void) | null;
    onAddTrigger?: ((payload: (typeof TRIGGERS)[number]['payload']) => void) | null;
    onOpenAssistant?: (() => void) | null;
    /** Sends a brief to the assistant (and opens it). Absent = the examples cannot be offered. */
    onSendBrief?: ((text: string) => void) | null;
    building?: boolean;
    caption?: string | null;
    startedAt?: number | null;
}

type TriggerPick = ((payload: (typeof TRIGGERS)[number]['payload']) => void) | null;

/** Every trigger as a card; dimmed and inert while the assistant is choosing. */
function TriggerGrid({ pick, building, catalog }: { catalog?: unknown; pick: NonNullable<TriggerPick>; building: boolean }) {
    const { t } = useTranslation();
    const copy = triggerCopy(t);
    const entries = triggersFor(catalog);
    return (
        <div
            className="grid grid-cols-1 @[28rem]/start:grid-cols-2 @[48rem]/start:grid-cols-12 gap-3 aria-disabled:opacity-60"
            data-testid="empty-trigger-grid"
            aria-disabled={building || undefined}
        >
            {entries.map((tr, index) => {
                const Icon = tr.icon;
                const [name, hint, tone] = copy[tr.id] || [tr.label, tr.desc, 'bg-[var(--bg-tertiary)] text-[var(--type-trigger)]'];
                const span = entries.length === 6 || index < 3 ? '@[48rem]/start:col-span-4' : '@[48rem]/start:col-span-3';
                return (
                    <button
                        key={tr.id}
                        type="button"
                        disabled={building}
                        onClick={() => pick(tr.payload)}
                        className={`group flex items-center gap-3 @[48rem]/start:flex-col @[48rem]/start:items-start text-left p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] shadow-xs transition enabled:hover:shadow-md enabled:hover:border-[var(--type-trigger)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)] ${span}`}
                    >
                        <span className="inline-flex shrink-0 items-center justify-between @[48rem]/start:w-full">
                            <span className={`inline-grid size-10 place-items-center rounded-xl ${tone}`}>
                                <Icon size={20} aria-hidden="true" />
                            </span>
                            <ArrowUpRight size={16} aria-hidden="true" className="hidden @[48rem]/start:block text-[var(--text-tertiary)] group-hover:text-[var(--type-trigger)]" />
                        </span>
                        <span>
                            <span className="block text-[15px] leading-5 font-semibold">{name}</span>
                            <span className="block mt-1 text-[13px] leading-[1.4] text-[var(--text-secondary)]">{hint}</span>
                        </span>
                    </button>
                );
            })}
        </div>
    );
}

/** "What should happen?": three example briefs that send, and the way to write your own. */
function AskFirst({ onSendBrief, onOpenAssistant, building }: { onSendBrief: ((text: string) => void) | null; onOpenAssistant: (() => void) | null; building: boolean }) {
    const { t } = useTranslation();
    return (
        <>
            <div className="flex items-center flex-wrap gap-3.5">
                <div className="w-12 h-12 grid place-items-center shrink-0 rounded-2xl text-[var(--type-ai)] bg-[color-mix(in_srgb,var(--type-ai)_12%,transparent)]" aria-hidden="true">
                    <Sparkles size={22} />
                </div>
                <div className="min-w-0 flex-1">
                    <div className="text-xl font-semibold leading-6">{t('automations.canvas.empty_ask', 'What should happen? Tell me in your own words.')}</div>
                    <div className="text-[13px] text-[var(--text-secondary)]">
                        {t('automations.canvas.empty_ask_sub', 'The assistant builds it with you and asks when something is unclear.')}
                    </div>
                </div>
            </div>
            {onSendBrief && (
                <div className="grid grid-cols-1 @[48rem]/start:grid-cols-3 gap-3" data-testid="empty-briefs">
                    {exampleBriefs(t).map((text) => (
                        <button
                            key={text}
                            type="button"
                            data-testid="empty-brief"
                            disabled={building}
                            onClick={() => onSendBrief(text)}
                            className="flex items-start gap-2.5 text-left px-4 py-3.5 rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--type-ai)] transition disabled:opacity-60"
                        >
                            <Sparkles size={15} aria-hidden="true" className="shrink-0 mt-0.5 text-[var(--type-ai)]" />
                            <span className="min-w-0">{text}</span>
                        </button>
                    ))}
                </div>
            )}
            {onOpenAssistant && (
                <button
                    type="button"
                    disabled={building}
                    onClick={onOpenAssistant}
                    className="self-start px-4 py-2.5 rounded-lg text-sm font-medium bg-[var(--accent-primary)] text-[var(--accent-primary-fg)] hover:opacity-90 disabled:opacity-50"
                >
                    {t('automations.canvas.empty_open_assistant', 'Describe it to the assistant')}
                </button>
            )}
        </>
    );
}

/** The trigger cards: second, under "or start from how it begins", when the assistant leads. */
function TriggerSection({ pick, building, labelled, catalog }: { catalog?: unknown; pick: TriggerPick; building: boolean; labelled: boolean }) {
    const { t } = useTranslation();
    if (!pick) return <div className="text-[13px] text-[var(--text-tertiary)]">{t('automations.canvas.empty_static', 'Start with a trigger.')}</div>;
    return (
        <>
            {labelled && <div className="mt-2 flex items-center gap-4 text-[13px] font-medium text-[var(--text-secondary)] after:flex-1 after:border-t after:border-[var(--border-default)]">{t('automations.canvas.empty_or_start', 'or start from how it begins')}</div>}
            <TriggerGrid catalog={catalog} pick={pick} building={building} />
        </>
    );
}

/** Without an assistant: the old question, how the automation starts. */
function StartHeader({ withSub }: { withSub: boolean }) {
    const { t } = useTranslation();
    return (
        <div className="text-center mb-3">
            <h2 className="m-0 text-[22px] @[48rem]/start:text-[26px] leading-tight font-semibold tracking-tight text-balance">
                {t('automations.canvas.empty_title', 'What does this automation start with?')}
            </h2>
            {withSub && (
                <p className="m-0 mt-2 text-sm leading-5 text-[var(--text-secondary)] text-balance">
                    {t('automation_library.choose_trigger', 'Choose what starts a run. You can add steps and test it before it goes live.')}
                </p>
            )}
        </div>
    );
}

export default function DiagramEmptyState({
    catalog, onRequestOpenPalette = null, onAddTrigger = null, onOpenAssistant = null, onSendBrief = null,
    building = false, caption = null, startedAt = null,
}: DiagramEmptyStateProps) {
    const pick: TriggerPick = onAddTrigger || (onRequestOpenPalette ? () => onRequestOpenPalette() : null);
    const askFirst = !!(onSendBrief || onOpenAssistant);
    return (
        <div className="@container/start w-full h-full flex flex-col overflow-y-auto overscroll-contain text-[var(--text-primary)] bg-[var(--bg-tertiary)]/30 [background-image:radial-gradient(var(--border-default)_0.8px,transparent_0.85px)] [background-size:18px_18px]">
            <div className="w-full max-w-[55rem] m-auto flex flex-col shrink-0 gap-4 px-4 @[40rem]/start:px-8 py-8">
                {askFirst ? (
                    <AskFirst onSendBrief={onSendBrief} onOpenAssistant={onOpenAssistant} building={building} />
                ) : (
                    <StartHeader withSub={!!pick} />
                )}
                {building && <BuildingLine caption={caption} startedAt={startedAt} />}
                <TriggerSection catalog={catalog} pick={pick} building={building} labelled={askFirst} />
            </div>
        </div>
    );
}
