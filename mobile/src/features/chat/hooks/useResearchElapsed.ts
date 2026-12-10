/**
 * How long an investigation has run: ticking every second while it runs, its stored duration once it ended. Only a
 * timer on this screen; nothing is fetched.
 */

import { useEffect, useState } from 'react';

import { researchProgress, type ResearchView } from '@/shared/stream';

export function useResearchElapsed(view: ResearchView): number {
    const running = view.state === 'running';
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if (!running) return undefined;
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [running]);
    return researchProgress(view, now).elapsedMs;
}
