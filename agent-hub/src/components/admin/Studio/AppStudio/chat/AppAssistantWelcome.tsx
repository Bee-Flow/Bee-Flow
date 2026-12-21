import { ArrowUpRight, CalendarDays, ContactRound, ListChecks, MailOpen, Plus } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { AppDefinition } from '../inspector/appDefinition';
import { findNode } from '../state/definitionOps';
import { countComponents } from './builderPaneModel';
import DataAssistantWelcome from './DataAssistantWelcome';
import { useEditorChrome } from '../editor/EditorChromeContext';
import { displayNodeName } from './WhatChanged';

/** Where a pick came from: an idea is a small targeted ask, a brief is a whole app in words. */
type WelcomePickKind = 'idea' | 'brief';

interface AppAssistantWelcomeProps {
    definition?: AppDefinition | null;
    /** The component the person has selected on the canvas. */
    selectedNodeId?: string | null;
    /** Tables of the app; null while unknown. */
    tableCount?: number | null;
    /** Offers an editable idea without starting a turn. */
    onPick?: (text: string, kind: WelcomePickKind) => void;
    /** The current work mode ('describe' | 'discuss' | 'plan' | 'build'). */
    workMode?: string;
    /** Switches the work mode; absent = the welcome cannot offer it. */
    onWorkModeChange?: ((mode: string) => void) | null;
}

const IDEA_ICONS = [MailOpen, CalendarDays, ContactRound];

/** An app with nothing built in it: no component on any screen and no table. */
export function isEmptyApp(definition: AppDefinition | null | undefined, tableCount: number | null | undefined): boolean {
    return countComponents(definition) === 0 && !tableCount;
}

/** Three briefs a person could have written themselves; a click prepares one for review. */
function appExampleBriefs(t: TranslateFn): string[] {
    return [
        t('studio_conversation.intake', 'Collect requests in a form and show which ones still need a reply.'),
        t('studio_conversation.planner', 'Plan the team’s week and let people reassign tasks.'),
        t('studio_conversation.contacts', 'Track customers, notes and follow-up dates in one place.'),
    ];
}

/** What the selected component is called to the person. */
function selectedLabelOf(definition: AppDefinition | null | undefined, nodeId: string | null | undefined, t: TranslateFn): string {
    if (!definition || !nodeId) return '';
    const node = findNode(definition, nodeId)?.node;
    return node ? displayNodeName(node, definition, t) : '';
}

function plural(t: TranslateFn, noun: 'screens' | 'tables', n: number): string {
    if (n === 0) return t(`app_studio.builder.welcome.${noun}_none`, noun === 'screens' ? 'no screens yet' : 'no tables yet');
    if (n === 1) return t(`app_studio.builder.welcome.${noun}_one`, noun === 'screens' ? '1 screen' : '1 table');
    return t(`app_studio.builder.welcome.${noun}_many`, noun === 'screens' ? '{n} screens' : '{n} tables', { n });
}

/** "I can see 4 screens and 2 tables." What the assistant has in front of it. */
function seenSentence(definition: AppDefinition | null | undefined, tableCount: number | null | undefined, t: TranslateFn): string {
    const screens = plural(t, 'screens', (definition?.screens || []).length);
    if (typeof tableCount !== 'number') return t('app_studio.builder.welcome.sees_screens_only', 'I can see {screens}.', { screens });
    return t('app_studio.builder.welcome.sees', 'I can see {screens} and {tables}.', { screens, tables: plural(t, 'tables', tableCount) });
}

/** At most three things worth asking next, read off the app itself. Each is a whole message. */
export function welcomeIdeas(definition: AppDefinition | null | undefined, hasSelection: boolean, tableCount: number | null | undefined, t: TranslateFn): string[] {
    const ideas: string[] = [];
    const add = (key: string, fallback: string) => ideas.push(t(`app_studio.builder.welcome.suggest.${key}`, fallback));
    if (hasSelection) {
        add('connect', 'Connect the selected component to data from a table');
        add('layout', 'Improve the layout of the selected component');
    }
    if (tableCount === 0) add('store', 'Store what people enter in a table');
    if ((definition?.screens || []).length) add('explain', 'Explain what this app does, screen by screen');
    add('new_screen', 'Add a new screen that fits what this app does');
    return [...new Set(ideas)].slice(0, 3);
}

function IdeaList({ ideas, onPick, kind, testId }: { ideas: string[]; onPick?: (text: string, kind: WelcomePickKind) => void; kind: WelcomePickKind; testId: string }) {
    if (!ideas.length) return null;
    return (
        <div className="studio-ideas">
            {ideas.map((text, index) => {
                const Icon = kind === 'brief' ? IDEA_ICONS[index] : Plus;
                return (
                    <button key={text} type="button" data-testid={testId} disabled={!onPick} onClick={() => onPick?.(text, kind)}>
                        <Icon size={15} aria-hidden />
                        <span>{text}</span>
                        <ArrowUpRight size={14} aria-hidden />
                    </button>
                );
            })}
        </div>
    );
}

/** The empty app: what should it do, the offer of "Describe it", and three example briefs. */
function EmptyAppWelcome({ onPick, workMode, onWorkModeChange }: Pick<AppAssistantWelcomeProps, 'onPick' | 'workMode' | 'onWorkModeChange'>) {
    const { t } = useTranslation();
    // Both modes ask a few questions before they plan; only 'describe' is offered.
    const planning = workMode === 'describe' || workMode === 'plan';
    return (
        <div className="flex min-w-0 flex-col gap-4 py-2 text-left">
            <div>
                <h2 className="text-xl font-semibold leading-tight tracking-tight text-[var(--text-primary)]">{t('studio_conversation.invite', 'What would you like to build?')}</h2>
                <p className="text-[13px] leading-5 mt-2 text-[var(--text-secondary)]">{t('studio_conversation.intro', 'Tell me who will use the app and what they need to do. You can also edit one of these examples.')}</p>
            </div>
            {planning && (
                <p role="status" data-testid="app-assistant-ask-first-on" className="flex items-start gap-2 text-xs leading-5 text-[var(--text-secondary)]">
                    <ListChecks size={14} className="shrink-0 mt-0.5 text-[var(--editor-accent)]" />
                    {t('app_studio.builder.welcome.ask_first_on', 'I will ask a few questions first, then make a plan. Tell me roughly what the app should do.')}
                </p>
            )}
            {!planning && onWorkModeChange && (
                <button type="button" data-testid="app-assistant-ask-first" onClick={() => onWorkModeChange('describe')}
                    className="studio-guided flex items-start gap-2.5 rounded-xl border p-3 text-left">
                    <ListChecks size={15} className="shrink-0 mt-0.5 text-[var(--editor-accent)]" />
                    <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-[var(--text-primary)]">
                            {t('studio_conversation.mode.describe', 'Guide me')}
                            <span className="rounded px-1.5 py-px text-[10px] font-medium text-[var(--editor-accent)] bg-[color-mix(in_srgb,var(--editor-accent)_10%,transparent)]">{t('app_studio.builder.welcome.recommended', 'Recommended')}</span>
                        </span>
                        <span className="mt-1 block text-xs leading-5 text-[var(--text-secondary)]">{t('app_studio.builder.welcome.ask_first_hint', 'I ask a few questions first, then write a plan in plain words and build it after your OK.')}</span>
                    </span>
                </button>
            )}
            <div>
                <div className="mb-1.5 text-xs font-medium text-[var(--text-secondary)]">{t('app_studio.builder.welcome.examples', 'For example')}</div>
                <IdeaList ideas={appExampleBriefs(t)} onPick={onPick} kind="brief" testId="app-assistant-example-brief" />
            </div>
        </div>
    );
}

/** The pane's invitation: an empty app asks what it should do, an existing one what to change. */
export default function AppAssistantWelcome({ definition = null, selectedNodeId = null, tableCount = null, onPick, workMode, onWorkModeChange = null }: AppAssistantWelcomeProps) {
    const { t } = useTranslation();
    const chrome = useEditorChrome();
    const selectedLabel = selectedLabelOf(definition, selectedNodeId, t);
    if (chrome?.dataTab && chrome.askAi) {
        return <DataAssistantWelcome tab={chrome.dataTab} draft={chrome.askAi} hasTables={!!tableCount} disabled={!onPick} />;
    }
    if (isEmptyApp(definition, tableCount) && !selectedLabel) {
        return <EmptyAppWelcome onPick={onPick} workMode={workMode} onWorkModeChange={onWorkModeChange} />;
    }
    return (
        <div className="flex min-w-0 flex-col gap-4 py-2 text-left">
            <div>
                <h2 className="text-xl font-semibold leading-tight tracking-tight text-[var(--text-primary)]">{t('app_studio.builder.welcome.existing', 'What would you like to change?')}</h2>
                <p data-testid="app-assistant-seen" className="text-[13px] leading-5 mt-2 text-[var(--text-secondary)]">
                    {seenSentence(definition, tableCount, t)}
                    {selectedLabel && <> {t('app_studio.builder.welcome.selected', 'You have \'{label}\' selected.', { label: selectedLabel })}</>}
                </p>
            </div>
            <IdeaList ideas={welcomeIdeas(definition, !!selectedLabel, tableCount, t)} onPick={onPick} kind="idea" testId="app-assistant-idea" />
        </div>
    );
}
