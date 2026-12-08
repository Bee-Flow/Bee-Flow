/**
 * The web sources of an answer on the right of the chat, in the place a file or a picture of the chat opens
 * (sideFile/SideFilePanel.tsx shows this for a `webSources` target): beside the chat on a wide screen, over it on a
 * narrow one, the whole screen on a phone. The same heading, close and "Back to the chat" as the file panel, and the
 * same keyboard: the focus goes to the heading when a person opens it and back to what opened it when it closes.
 *
 * It follows the answer in the chat that holds these searches: a search that arrives while the answer is written
 * shows up here, and what the finished answer cites is marked. When that answer is gone (another chat opened) the
 * panel closes.
 */
import { useEffect, useMemo, useRef } from 'react';
import { ArrowLeft, X } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { SideFileState } from '@/AgentHub/useSideFileState';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import usePanelFocus from '../sideFile/usePanelFocus';
import type { WebSourcesTarget } from '../sideFile/sideFileEvents';
import { findWebSources } from './messageSources';
import { WebSourcesView } from './WebSourcesView';

interface PanelProps {
    state: SideFileState;
    target: WebSourcesTarget;
    /** The chat's messages: the answer these sources belong to is found in them. */
    messages: readonly unknown[];
    fullScreen?: boolean;
}

/** The answer's sources as the chat holds them now; what the panel was opened with until (or unless) it is found. */
function useFollowedSources(target: WebSourcesTarget, messages: readonly unknown[], close: () => void) {
    const live = useMemo(() => findWebSources(messages, target.key), [messages, target.key]);
    const seen = useRef(false);
    useEffect(() => {
        if (live) seen.current = true;
        // The answer was in this chat and is not any more: another chat is on screen.
        else if (seen.current) close();
    }, [live, close]);
    return live ?? { cards: target.searches, answer: target.answer };
}

export default function WebSourcesPanel({ state, target, messages, fullScreen = false }: PanelProps) {
    const { t } = useTranslation();
    const { headingRef, close, back } = usePanelFocus(state);
    const shown = useFollowedSources(target, messages, state.close);
    return (
        <section className={`${fullScreen ? 'fixed inset-0 z-50' : 'h-full'} flex min-w-0 flex-col bg-[var(--bg-primary)] outline-none`} tabIndex={-1}
            aria-label={target.title} data-testid="side-file-panel" data-web-sources="">
            <header className="flex min-h-12 shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] px-4 py-1.5">
                {back && (
                    <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={back} className="-ml-2">{t('chat_file_panel.back_to_chat', 'Back to the chat')}</Button>
                )}
                {/* Where the focus lands when the panel opens; a heading is text, not a control, so it draws no ring. */}
                <h2 ref={headingRef} tabIndex={-1} className="m-0 min-w-0 flex-1 truncate text-sm font-semibold leading-snug outline-none">{target.title}</h2>
                <IconButton icon={X} size="sm" label={t('chat_file_viewer.close', 'Close')} onClick={close} />
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
                <WebSourcesView key={target.key} cards={shown.cards} answer={shown.answer} from={target} />
            </div>
        </section>
    );
}

/** Under the bar of a photo opened from the sources: the way back to them, in the same place. */
export function BackToSources({ state, target }: { state: SideFileState; target: WebSourcesTarget }) {
    const { t } = useTranslation();
    const hasSources = target.searches.some((card) => card.sources.length > 0);
    return (
        <div className="flex shrink-0 items-center border-b border-[var(--border-subtle)] px-2 py-1">
            <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={() => state.open({ name: target.title, webSources: target })}>
                {hasSources ? t('chat_web_results.all_sources', 'All sources') : t('chat_web_results.all_photos', 'All photos')}
            </Button>
        </div>
    );
}
