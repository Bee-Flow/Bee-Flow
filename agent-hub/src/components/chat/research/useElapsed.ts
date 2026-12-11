import useNow from '@/hooks/useNow';
import { researchProgress, type ResearchView } from '@/hooks/useChatEngine/research/researchModel';

/**
 * How long an investigation has run: ticking every second while it runs, its stored duration once it ended. Only a
 * timer on this screen; nothing is fetched.
 */
export default function useElapsed(view: ResearchView | null): number {
    const running = view?.state === 'running';
    const now = useNow(running ? 1000 : undefined);
    return view ? researchProgress(view, now).elapsedMs : 0;
}
