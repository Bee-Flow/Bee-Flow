import { Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import ActivityIndicator, { type ToolRow } from './ActivityIndicator';
import { currentStep } from './activityModel';
import { messageSteps } from './activitySteps';
import type { ChatMessage } from './messageTypes';
import type { SkillSummary } from '@/hooks/useChatEngine/types';
import useTranslation from '@/hooks/useTranslation';

/** How long the text must stand still before the line under it says what is going on. */
export const QUIET_MS = 800;

/**
 * True once `signal` has not changed for `ms`. The timer's answer is kept WITH the signal it was about, so a new
 * signal is "not quiet" at once, without a state change in between.
 */
function useQuiet(signal: unknown, ms: number): boolean {
    const [quietFor, setQuietFor] = useState<{ signal: unknown } | null>(null);
    useEffect(() => {
        const timer = setTimeout(() => setQuietFor({ signal }), ms);
        return () => clearTimeout(timer);
    }, [signal, ms]);
    return quietFor !== null && quietFor.signal === signal;
}

/**
 * The sign of life under an answer that is being written. Once some text has streamed, a later tool round or the
 * model thinking between rounds showed only above that text, so someone reading at the bottom looked at a page
 * that had stopped. This line stands at the tail of the text: when no new text has arrived for a moment it says
 * what is going on (the step now running, in the words of its row; else the phase, or that the answer is being
 * written), and it goes the moment text flows again.
 *
 * Its height is reserved for as long as the answer streams, so the line coming and going moves nothing.
 */
export default function StreamingTail({ msg, text, sessionSkills = [] }: { msg: ChatMessage; text: string; sessionSkills?: SkillSummary[] }) {
    const { t, resolvedLocale } = useTranslation();
    const quiet = useQuiet(text, QUIET_MS);
    const english = !resolvedLocale || resolvedLocale.toLowerCase().startsWith('en');
    const { rows, steps } = messageSteps(msg, { t, sessionSkills, english });
    const current = quiet ? currentStep(steps) : null;
    const row = current ? rows[current.index] : null;
    return (
        <div className="min-h-7" data-testid="streaming-tail" aria-live="polite">
            {quiet && row && (
                <div className="flex items-center gap-2 py-1 text-xs text-[var(--text-secondary)] animate-fade-in motion-reduce:animate-none" data-testid="streaming-tail-step">
                    <Loader2 size={12} className="flex-shrink-0 animate-spin motion-reduce:animate-none" />
                    <span className="min-w-0 truncate italic">{row.title}</span>
                    {row.detail && <span className="min-w-0 shrink-[3] truncate text-[var(--text-tertiary)]">{row.detail}</span>}
                </div>
            )}
            {quiet && !row && (
                <ActivityIndicator msg={msg as ChatMessage & { toolCall?: ToolRow | null; toolHistory?: ToolRow[]; currentPhase?: { stage: string; detail?: string } | null }} sessionSkills={sessionSkills} />
            )}
        </div>
    );
}
