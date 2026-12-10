import { endResearchView, readResearchSnapshot } from './researchModel';

/**
 * A message whose Investigate view is still running, closed as stopped or
 * failed (a stop, a server `error`, a `done` that came early), so no spinner
 * stays behind. Any other message comes back as it is.
 */
export function withResearchEnded<M extends { swarm?: unknown }>(message: M, outcome: 'stopped' | 'failed', now: number): M {
    if (message.swarm == null) return message;
    const view = readResearchSnapshot(message.swarm);
    if (!view || view.state !== 'running') return message;
    return { ...message, swarm: endResearchView(view, outcome, now) };
}
