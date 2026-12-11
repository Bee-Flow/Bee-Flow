/**
 * An Investigate run's activity on the right of the chat, in the place a file or the web sources open
 * (sideFile/SideFilePanel.tsx shows this for a `research` target): the same heading, close and "Back to the chat" as
 * the file panel, and the same keyboard.
 *
 * It follows the message that carries the run (by its run id), so a search that lands while the run is going shows
 * up here at once. When that message is gone (another chat opened, the turn was retried) the panel closes.
 */
import { useEffect, useMemo, useRef } from 'react';
import { ArrowLeft, X } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { SideFileState } from '@/AgentHub/useSideFileState';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { findResearchMessage } from '@/hooks/useChatEngine/research/researchModel';
import usePanelFocus from '../sideFile/usePanelFocus';
import type { ResearchTarget } from '../sideFile/sideFileEvents';
import { ResearchActivityView } from './ResearchActivityView';

interface PanelProps {
    state: SideFileState;
    target: ResearchTarget;
    /** The chat's messages: the run is found in them by its id. */
    messages: readonly unknown[];
    fullScreen?: boolean;
}

/** The run as the chat holds it now; the panel closes once a run it had found is gone. */
function useFollowedRun(target: ResearchTarget, messages: readonly unknown[], close: () => void) {
    const live = useMemo(() => findResearchMessage(messages as ReadonlyArray<{ swarm?: unknown }>, target.runId), [messages, target.runId]);
    const seen = useRef(false);
    useEffect(() => {
        if (live) seen.current = true;
        else if (seen.current) close();
    }, [live, close]);
    return live;
}

export default function ResearchActivityPanel({ state, target, messages, fullScreen = false }: PanelProps) {
    const { t } = useTranslation();
    const { headingRef, close, back } = usePanelFocus(state);
    const view = useFollowedRun(target, messages, state.close);
    return (
        <section className={`${fullScreen ? 'fixed inset-0 z-50' : 'h-full'} flex min-w-0 flex-col bg-[var(--bg-primary)] outline-none`} tabIndex={-1}
            aria-label={target.title} data-testid="side-file-panel" data-research="">
            <header className="flex min-h-12 shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] px-4 py-1.5">
                {back && (
                    <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={back} className="-ml-2">{t('chat_file_panel.back_to_chat', 'Back to the chat')}</Button>
                )}
                <h2 ref={headingRef} tabIndex={-1} className="m-0 min-w-0 flex-1 truncate text-sm font-semibold leading-snug outline-none">{target.title}</h2>
                <IconButton icon={X} size="sm" label={t('chat_file_viewer.close', 'Close')} onClick={close} />
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
                {view && <ResearchActivityView view={view} />}
            </div>
        </section>
    );
}
