import { Bell, Bot, Play, Settings2, ShieldCheck, SlidersHorizontal, Users } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import { useTranslation } from '@/hooks/useTranslation';
import { readinessStamp, useReadiness } from '@/api/queries/automation/readiness';
import AssistantCapabilities from '../chat/AssistantCapabilities';
import AdvancedSection from './AdvancedSection';
import AiActSection, { aiActOpen, aiActVisible } from './AiActSection';
import GeneralSection from './GeneralSection';
import NotificationsSection from './NotificationsSection';
import ReadinessRail from './ReadinessRail';
import type { ReadinessActions } from './ReadinessChecklist';
import SharingSection from './SharingSection';
import StartSection from './StartSection';
import { ReadOnlyFieldset, canEditAutomation, useQueuedSave } from './settingsUi';
import type { SaveFn, SettingsAutomation } from './settingsUi';
import type { BuilderTab } from '../useBuilderTabUrl';

export type SettingsSectionId = 'general' | 'start' | 'notifications' | 'sharing' | 'ai-act' | 'advanced' | 'assistant';
const ICONS = { general: Settings2, start: Play, notifications: Bell, sharing: Users, 'ai-act': ShieldCheck, assistant: Bot, advanced: SlidersHorizontal };
const SETTINGS_SECTIONS: SettingsSectionId[] = ['general', 'start', 'notifications', 'sharing', 'ai-act', 'assistant', 'advanced'];

export interface SettingsPageProps extends Pick<ReadinessActions, 'onReview'> {
    automation: SettingsAutomation | null;
    onSave: SaveFn;
    workMode?: string;
    onWorkModeChange?: (mode: string) => void;
    /** Section to scroll to on open (a deep link, or a click in the header/rail). */
    initialSection?: SettingsSectionId | string | null;
    /** Switch the builder to another tab ('build', 'runs', 'versions'). */
    onOpenTab?: (tab: BuilderTab) => void;
    /** The automation row changed outside `onSave` (trash, restore). */
    onAutomationChange?: (next: SettingsAutomation) => void;
}

const isSection = (v: unknown): v is SettingsSectionId => SETTINGS_SECTIONS.includes(v as SettingsSectionId);

// In a smaller Studio pane the checklist shares the contents column.
// A full laptop screen leaves room for all three columns side by side.
const PAGE_GRID = [
    'min-h-full grid grid-cols-1',
    '@[900px]/settings:grid-cols-[248px_minmax(0,860px)] @[900px]/settings:justify-center',
    '@[1260px]/settings:grid-cols-[232px_minmax(0,880px)_312px]',
    '@[1600px]/settings:grid-cols-[256px_minmax(0,940px)_336px]',
].join(' ');
const SIDE = 'contents @[900px]/settings:block @[900px]/settings:col-start-1 @[900px]/settings:row-start-1 @[900px]/settings:border-r border-[var(--border-default)] @[1260px]/settings:contents';
const SIDE_STICKY = 'contents @[900px]/settings:block @[900px]/settings:sticky @[900px]/settings:top-0 @[900px]/settings:max-h-[calc(100dvh-7rem)] @[900px]/settings:overflow-y-auto @[1260px]/settings:contents';
const TOC_CELL = 'row-start-1 min-w-0 @[1260px]/settings:col-start-1 @[1260px]/settings:border-r border-[var(--border-default)]';
const TOC_NAV = 'sticky top-0 flex flex-wrap gap-1 p-4 pb-0 @[900px]/settings:flex-col @[900px]/settings:flex-nowrap @[900px]/settings:py-6 @[1260px]/settings:max-h-[calc(100dvh-7rem)] @[1260px]/settings:overflow-y-auto';
const RAIL_CELL = 'row-start-3 min-w-0 border-t border-[var(--border-default)] @[900px]/settings:border-t-0 @[1260px]/settings:col-start-3 @[1260px]/settings:row-start-1 @[1260px]/settings:border-l';
const RAIL_ASIDE = 'sticky top-0 px-4 py-6 @[900px]/settings:pt-0 @[1260px]/settings:px-5 @[1260px]/settings:pt-6 @[1260px]/settings:max-h-[calc(100dvh-7rem)] @[1260px]/settings:overflow-y-auto';
const CONTENT = 'min-w-0 row-start-2 px-4 py-6 @[900px]/settings:row-start-1 @[900px]/settings:col-start-2 @[900px]/settings:px-8 @[1450px]/settings:px-10';

function moveFocus(event: KeyboardEvent<HTMLButtonElement>) {
    const list = [...event.currentTarget.closest('nav')!.querySelectorAll('button')];
    const index = list.indexOf(event.currentTarget);
    if (index < 0) return;
    const next: Record<string, number> = {
        ArrowDown: index + 1, ArrowRight: index + 1, ArrowUp: index - 1, ArrowLeft: index - 1,
        Home: 0, End: list.length - 1,
    };
    if (!Object.hasOwn(next, event.key) || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    list[(next[event.key] + list.length) % list.length]?.focus();
}

function useVisibleSection(showAiAct: boolean, initial: string | null) {
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const sectionRefs = useRef<Partial<Record<SettingsSectionId, HTMLElement | null>>>({});
    const [active, setActive] = useState<SettingsSectionId>(isSection(initial) ? initial : 'general');
    const [expand, setExpand] = useState(0);

    // Track the section at the top edge, not the previous section's last
    // few pixels. At the end a short final section may never reach that edge.
    useEffect(() => {
        const root = scrollRef.current;
        if (!root) return;
        let frame = 0;
        const measure = () => {
            const anchor = root.getBoundingClientRect().top + 32;
            const last = root.scrollTop > 0 && root.scrollTop + root.clientHeight >= root.scrollHeight - 4;
            const visible = SETTINGS_SECTIONS.filter(id => (sectionRefs.current[id]?.getBoundingClientRect().top ?? Infinity) <= anchor);
            setActive(last ? 'advanced' : visible.at(-1) ?? 'general');
            frame = 0;
        };
        const onScroll = () => { if (!frame) frame = requestAnimationFrame(measure); };
        root.addEventListener('scroll', onScroll, { passive: true });
        return () => { cancelAnimationFrame(frame); root.removeEventListener('scroll', onScroll); };
    }, []);

    const scrollTo = (id: SettingsSectionId) => {
        setActive(id);
        if (id === 'advanced') setExpand(n => n + 1);
        const el = sectionRefs.current[id];
        el?.focus({ preventScroll: true });
        el?.scrollIntoView?.({ block: 'start' });
    };

    // Wait until the AI Act section exists before applying a deep link.
    const linkReady = initial !== 'ai-act' || showAiAct;
    useAdjustOnChange([initial, linkReady], () => {
        if (linkReady && isSection(initial)) setActive(initial);
    });
    useEffect(() => {
        if (linkReady && isSection(initial)) {
            sectionRefs.current[initial]?.scrollIntoView?.({ block: 'start' });
        }
    }, [initial, linkReady]);
    useEffect(() => {
        if (expand) sectionRefs.current.advanced?.scrollIntoView?.({ block: 'start' });
    }, [expand]);
    return { active, scrollRef, sectionRefs, scrollTo, expand };
}

export default function SettingsPage({ automation, onSave: saveRow, onReview, initialSection: link = null, onAutomationChange, workMode = 'approve', onWorkModeChange }: SettingsPageProps) {
    const { t } = useTranslation();
    const initialSection = link;
    const onSave = useQueuedSave(saveRow, automation?.definition);
    const prefix = useId();
    const readiness = useReadiness(automation?.id || null, readinessStamp(automation));
    const showAiAct = aiActVisible(readiness.data);
    const { active, scrollRef, sectionRefs, scrollTo, expand } = useVisibleSection(showAiAct, initialSection);
    const readOnly = !!automation && !canEditAutomation(automation);

    const labels: Record<SettingsSectionId, string> = {
        general: t('automations.settings.general', 'General'),
        start: t('automations.settings.start_section', 'Start'),
        notifications: t('automations.settings.notifications', 'Notifications'),
        sharing: t('automations.settings.sharing', 'Who can do what'),
        'ai-act': t('automations.settings.ai_act', 'AI Act check'),
        assistant: t('automations.assistant.title', 'Assistant'),
        advanced: t('automations.settings.advanced', 'Advanced'),
    };
    const visible = SETTINGS_SECTIONS.filter((s) => (s !== 'ai-act' || showAiAct) && (s !== 'assistant' || !!onWorkModeChange));

    const section = (id: SettingsSectionId, body: ReactNode) => (
        <section
            key={id}
            data-section={id}
            id={`${prefix}-${id}`} tabIndex={-1}
            aria-label={labels[id]}
            ref={(el) => { sectionRefs.current[id] = el; }}
            className="scroll-mt-5 py-6 focus:outline-none first:pt-0 border-t first:border-t-0 border-[var(--border-default)]"
        >
            {body}
        </section>
    );

    return (
        <div ref={scrollRef} className="@container/settings h-full overflow-y-auto bg-[var(--bg-primary)] text-[13px] leading-5 text-[var(--text-primary)]">
            <div className={PAGE_GRID}>
                {/* The side column. Wide: it dissolves (contents) and the table
                    of contents and the rail each take their own column. Middle:
                    one sticky column, contents above the checklist. Narrow: it
                    dissolves again, contents on top and the rail at the end. */}
                <div className={SIDE}>
                    <div className={SIDE_STICKY}>
                        <div className={TOC_CELL}>
                            <nav aria-label={t('automations.settings.toc', 'Settings sections')} className={TOC_NAV}>
                                <div className="hidden @[900px]/settings:block mb-2 px-3 text-[11px] font-semibold tracking-[.06em] uppercase text-[var(--text-secondary)]">{t('automations.settings.toc', 'Settings sections')}</div>
                                {visible.map((id) => {
                                    const current = active === id;
                                    const Icon = ICONS[id];
                                    return (
                                        <button
                                            key={id}
                                            type="button"
                                            aria-controls={`${prefix}-${id}`}
                                            aria-current={current ? 'true' : undefined}
                                            onKeyDown={moveFocus}
                                            onClick={() => scrollTo(id)}
                                            className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-left text-[13px] border transition-colors focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)] ${current
                                                ? 'bg-[var(--bg-secondary)] border-[var(--border-default)] shadow-[inset_3px_0_0_var(--accent-primary)] font-semibold text-[var(--text-primary)]'
                                                : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)]'}`}
                                        >
                                            <Icon size={16} className="shrink-0" aria-hidden />
                                            {labels[id]}
                                            {id === 'ai-act' && aiActOpen(readiness.data) && (
                                                <span
                                                    className="ml-auto w-[7px] h-[7px] rounded-full bg-[var(--warning)]"
                                                    role="img"
                                                    aria-label={t('automations.settings.ai_act_missing', 'Not done yet')}
                                                />
                                            )}
                                        </button>
                                    );
                                })}
                            </nav>
                        </div>
                        <div className={RAIL_CELL}>
                            <aside className={RAIL_ASIDE} aria-label={t('automation_canvas.checklist', 'Publication checks')}>
                                <ReadinessRail
                                    automation={automation}
                                    onOpenSection={(id: string) => { if (isSection(id)) scrollTo(id); }}
                                    onReview={onReview}
                                    extrasClassName="hidden @[1260px]/settings:contents"
                                />
                            </aside>
                        </div>
                    </div>
                </div>
                <div className={CONTENT}>
                    {readOnly && (
                        <p role="note" className="mb-4 px-3 py-2 rounded-lg bg-[var(--bg-secondary)] text-[var(--text-secondary)]">
                            {t('automations.settings.read_only', 'You can look at these settings. Only the owner and people who can edit may change them.')}
                        </p>
                    )}
                    {section('general', <GeneralSection automation={automation} onSave={onSave} onAutomationChange={onAutomationChange} readOnly={readOnly} />)}
                    {section('start', <ReadOnlyFieldset readOnly={readOnly}><StartSection automation={automation} onSave={onSave} /></ReadOnlyFieldset>)}
                    {section('notifications', <ReadOnlyFieldset readOnly={readOnly}><NotificationsSection automation={automation} onSave={onSave} /></ReadOnlyFieldset>)}
                    {section('sharing', <SharingSection automation={automation} onSave={onSave} onAutomationChange={onAutomationChange} />)}
                    {showAiAct && section('ai-act', <AiActSection automation={automation} onSave={onSave} />)}
                    {onWorkModeChange && section('assistant', <AssistantCapabilities workMode={workMode} onChange={onWorkModeChange} />)}
                    {section('advanced', <AdvancedSection automation={automation} onSave={onSave} defaultOpen={initialSection === 'advanced'} expandRequest={expand} readOnly={readOnly} />)}
                </div>
            </div>
        </div>
    );
}
