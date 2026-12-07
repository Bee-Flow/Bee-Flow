import {
    Cpu, Wrench, Brain, BookOpen, FileText, Layers, Sparkles, Shield, Loader, History, ListTree,
    type LucideIcon,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { plainStepTitle, visibleToolHistory } from './toolSteps';
import type { SkillSummary } from '@/hooks/useChatEngine/types';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateParams } from '@/hooks/useTranslation';
import { getToolLabel, getToolIcon, toolNameToCatalogId } from '@/utils/helpers';
import AppEmoji from '../../icons/AppEmoji';

export interface ToolRow {
    name: string;
    status: string;
    args?: { skill_ids?: unknown };
    endTime?: number;
}

const STAGE_ICONS: Record<string, LucideIcon> = {
    tier_classify:          Cpu,
    model_resolved:         Cpu,
    loading_tools:          Wrench,
    memory_lookup:          Brain,
    kb_search:              BookOpen,
    processing_attachments: FileText,
    compacting:             Layers,
    building_prompt:        Sparkles,
    guardrails:             Shield,
    privacy_scan:           Shield,
    privacy_scan_file:      Shield,
    privacy_scan_large:     Shield,
    privacy_scan_results:   Shield,
    tool_pre_check:         ListTree,
    processed_history:      History,
    streaming_start:        Loader,
};

/** Stages whose line lives outside the `chat.phase.<stage>` keys. */
const STAGE_KEYS: Readonly<Record<string, string>> = {
    privacy_scan_results: 'trust.phase_privacy_scan_results',
};

const SESSION_SKILL_TOOL_NAMES = new Set(['activate_session_skill', 'activate_skill']);

function skillAwareLabel(t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams) => string, toolEntry: ToolRow | null | undefined, sessionSkills: SkillSummary[] | undefined) {
    if (!toolEntry || !SESSION_SKILL_TOOL_NAMES.has(toolEntry.name)) return null;
    const ids = Array.isArray(toolEntry.args?.skill_ids) ? toolEntry.args.skill_ids : [];
    if (ids.length === 0 || !Array.isArray(sessionSkills) || sessionSkills.length === 0) return null;
    const match = sessionSkills.find(s => s.id === ids[0]);
    if (!match) return null;
    return typeof match.order === 'number'
        ? t('chat.msg.tool_skill_step', 'Step {order}: {name}', { order: match.order, name: match.name })
        : match.name;
}

/** After how many seconds on the same line it says more than "Thinking…". */
const WAIT_LONGER_S = 8;
const WAIT_LONG_S = 30;

/**
 * The line while nothing else can be named. It starts short and, when the wait goes on, says in plain words that the
 * work is still going and why it can take a while, so a long answer or a file being written never looks stuck.
 */
function WaitingLabel({ afterSteps }: { afterSteps: boolean }) {
    const { t } = useTranslation();
    const [waited, setWaited] = useState(0);
    useEffect(() => {
        const started = Date.now();
        const timer = setInterval(() => setWaited(Math.floor((Date.now() - started) / 1000)), 1000);
        return () => clearInterval(timer);
    }, []);
    if (waited >= WAIT_LONG_S) return <>{t('chat.activity.taking_long', 'This takes longer than usual. Bee is still working; you can wait, or stop and ask for less at once.')}</>;
    if (waited >= WAIT_LONGER_S) {
        return <>{afterSteps
            ? t('chat.activity.writing_long', 'Writing the answer. A long answer or a file takes a little longer.')
            : t('chat.activity.thinking_long', 'Still working on it. A long answer or a file takes a little longer.')}</>;
    }
    return <>{afterSteps ? t('chat.activity.writing', 'Writing the answer…') : t('chat.activity.thinking', 'Thinking…')}</>;
}

/**
 * The "what is the AI doing right now" line shown while a message is
 * streaming but no content has arrived yet.
 *
 * Priority (most informative first):
 *   1. A tool is currently running       → "🔍 Searching the web"
 *   2. A pre-LLM phase is active         → "Searching knowledge base…"
 *   3. The last tool just finished       → "✓ Searched the web"
 *   4. Generic fallback                  → "Thinking…" (translated)
 *
 * ONCE A TOOL HAS RUN, THE STEP LINE ABOVE OWNS THE TOOLS. <ChatActivity/>
 * says which step is going on, so branches 1 and 3 would repeat it. With that
 * line present this one renders nothing while a tool runs (or its call is
 * being written) and falls through to the phase or "Thinking…" between calls,
 * which is the one thing the step line cannot show: the model composing its
 * next move.
 */
interface ActivityIndicatorProps {
    msg: {
        toolCall?: ToolRow | null;
        currentPhase?: { stage: string; detail?: string } | null;
        toolHistory?: ToolRow[];
    };
    sessionSkills?: SkillSummary[];
}

export function ActivityIndicator({ msg, sessionSkills = [] }: ActivityIndicatorProps) {
    const { t } = useTranslation();

    const cardAbove = visibleToolHistory(msg).length > 0;

    const runningTool = msg.toolCall?.status === 'running' && msg.toolCall?.name !== 'sequentialthinking'
        ? msg.toolCall
        : null;

    // A call the model is still writing is on the step line above too.
    const preparing = visibleToolHistory(msg).some(entry => entry.status === 'preparing');
    if (cardAbove && (runningTool || preparing)) return null;

    const phase = !runningTool && msg.currentPhase?.stage ? msg.currentPhase : null;

    const lastDoneTool = !runningTool && !phase && !cardAbove
        ? (msg.toolHistory || [])
            .filter((entry: ToolRow): boolean => entry.status === 'done' && entry.name !== 'sequentialthinking')
            .slice(-1)[0] || null
        : null;

    let icon: React.JSX.Element | null = null;
    let label: React.ReactNode;
    let key: string;
    let dim = false;

    if (runningTool) {
        const runningEntry = (msg.toolHistory || []).find(
            e => e.status === 'running' && e.name === runningTool.name
        );
        label = skillAwareLabel(t, runningEntry, sessionSkills) || plainStepTitle(runningTool.name, t, true) || getToolLabel(runningTool.name);
        const catalogId = toolNameToCatalogId(runningTool.name);
        const defaultEmoji = getToolIcon(runningTool.name);
        icon = <AppEmoji id={catalogId} default={defaultEmoji} className="text-xs" />;
        key = `tool:${runningTool.name}`;
    } else if (phase) {
        const Icon = STAGE_ICONS[phase.stage] || Loader;
        const tkey = Object.hasOwn(STAGE_KEYS, phase.stage) ? STAGE_KEYS[phase.stage] : `chat.phase.${phase.stage}`;
        const translated = t(tkey, phase.detail ? { detail: phase.detail } : undefined);
        const fallback = phase.detail
            ? `${phase.stage.replace(/_/g, ' ')}: ${phase.detail}`
            : phase.stage.replace(/_/g, ' ');
        label = translated === tkey ? fallback : translated;
        icon = (
            <Icon
                className="w-3.5 h-3.5 animate-pulse text-[var(--text-muted)]"
            />
        );
        key = `phase:${phase.stage}`;
    } else if (lastDoneTool) {
        label = skillAwareLabel(t, lastDoneTool, sessionSkills) || plainStepTitle(lastDoneTool.name, t) || getToolLabel(lastDoneTool.name);
        const catalogId = toolNameToCatalogId(lastDoneTool.name);
        const defaultEmoji = getToolIcon(lastDoneTool.name);
        icon = (
            <span className="inline-flex items-center gap-1">
                <span className="[color:var(--accent-primary)] [opacity:0.7]">✓</span>
                <AppEmoji id={catalogId} default={defaultEmoji} className="text-xs" />
            </span>
        );
        dim = true;
        key = `done:${lastDoneTool.name}:${lastDoneTool.endTime || ''}`;
    } else {
        // Between steps there is no event to name: the line says what Bee is doing by where the turn is (before any
        // step: thinking; after one: writing), and says so in plain words when that takes long.
        const afterSteps = (msg.toolHistory || []).some((entry) => entry.status === 'done' && entry.name !== 'sequentialthinking');
        label = <WaitingLabel afterSteps={afterSteps} />;
        key = afterSteps ? 'fallback:writing' : 'fallback';
    }

    return (
        <div
            key={key}
            className="flex items-center gap-2 py-1 animate-fade-in"
            data-activity={key}
        >
            {icon}
            <span
                className="text-xs italic"
                style={{
                    color: dim ? 'var(--text-tertiary)' : 'var(--text-secondary)',
                    opacity: dim ? 0.75 : 1,
                }}
            >
                {label}
            </span>
            <span className="flex items-center gap-0.5 ml-0.5">
                <span
                    className="w-1 h-1 rounded-full animate-pulse bg-[var(--accent-primary)]"
                />
                <span
                    className="w-1 h-1 rounded-full animate-pulse [background:var(--accent-primary)] [animation-delay:150ms]"
                />
                <span
                    className="w-1 h-1 rounded-full animate-pulse [background:var(--accent-primary)] [animation-delay:300ms]"
                />
            </span>
        </div>
    );
}

export default ActivityIndicator;
