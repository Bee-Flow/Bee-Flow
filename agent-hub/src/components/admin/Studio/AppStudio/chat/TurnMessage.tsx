import { LoaderCircle } from 'lucide-react';
import type { Components } from 'react-markdown';
import MarkdownRenderer from '@/components/renderers/MarkdownRenderer';
import useTranslation from '@/hooks/useTranslation';
import type { BuildPhaseInfo } from '../editor/BuildCueContext';
import { callsOf, progressLabel, provisionalIssue } from './activitySummary';
import { plainLine } from './conversationCopy';

const STUDIO_PROSE: Components = {
    pre: () => null,
    code: ({ children }) => <>{children}</>,
};

/** Regular markdown for headings, lists, tables and links, without source previews. */
export function AssistantAnswer({ content, live }: { content: string; live: boolean }) {
    return (
        <MarkdownRenderer
            key={live ? 'live' : 'complete'}
            content={content} components={STUDIO_PROSE} isLoading={live}
            className="studio-answer min-w-0 text-[var(--text-primary)]"
        />
    );
}

export interface ProgressProps {
    currentPhase: BuildPhaseInfo | null;
    continuation: { phase: unknown; total: number | null } | null;
    waitingForFirstToken: boolean;
    activeTask?: string;
    toolDraft?: string | null;
    toolCalls?: unknown;
}

function ProgressCount({ currentPhase, continuation }: Pick<ProgressProps, 'currentPhase' | 'continuation'>) {
    const { t } = useTranslation();
    const step = currentPhase?.index ?? continuation?.phase;
    const total = currentPhase?.total ?? continuation?.total;
    if (typeof step !== 'number' || step <= 0 || !total || step > total) return null;
    return <span className="ml-1.5 text-xs tabular-nums">{t('studio_conversation.part', '{step} of {total}', { step, total })}</span>;
}

export function TurnProgress({ currentPhase, continuation, waitingForFirstToken, activeTask, toolDraft, toolCalls }: ProgressProps) {
    const { t } = useTranslation();
    const last = callsOf(toolCalls).at(-1);
    const current = toolDraft ?? last?.name;
    const label = plainLine(activeTask) || plainLine(currentPhase?.label);
    const message = continuation && !current
        ? t('studio_conversation.continue', 'Continuing your request…')
        : !toolDraft && provisionalIssue(last) ? t('studio_visual.adjusting', 'Checking what needs adjusting…') : progressLabel(current, t);
    return (
        <div role="status" aria-atomic="true" className="flex items-start gap-2 text-[13px] leading-5 text-[var(--text-secondary)]"
            data-testid={waitingForFirstToken ? 'builder-waiting-card' : 'builder-progress'}>
            <LoaderCircle aria-hidden size={15} className="mt-0.5 shrink-0 text-[var(--type-ai)] motion-safe:animate-spin" />
            <div className="min-w-0 wrap-anywhere">
                {label && label !== message && (
                    <div className="line-clamp-2 font-medium text-[var(--text-primary)]">{label}</div>
                )}
                <span>{message}</span>
                <ProgressCount currentPhase={currentPhase} continuation={continuation} />
            </div>
        </div>
    );
}
