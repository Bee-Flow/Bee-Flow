/**
 * The order in which the agents of a team run work: an agent starts when everything it waits for
 * has finished, and no more than `parallel` agents work at the same moment (0 = no limit).
 *
 *   await runInOrder(agents, { parallel, run, stopped, skipped });
 *
 * `run(agent)` answers whether the agent finished its part. An agent that waits for one that did
 * not finish never starts: `skipped(agent, thatOne)` is told, and so are the agents that wait for
 * it in turn. Once `stopped()` answers true nothing new starts; what runs is awaited.
 *
 * The same shape as a phase of the research swarm (core/swarms/swarmRuntime.js: the workers of a
 * phase run side by side, one failure does not end the others), with a dependency per agent
 * instead of fixed phases. Pure: no database, no I/O.
 */

export interface Ordered {
    id: string;
    /** The ids this one waits for; an id that is not in the list is ignored. */
    after: readonly string[];
}

export interface OrderOptions<T extends Ordered> {
    parallel: number;
    run: (item: T) => Promise<boolean>;
    stopped: () => boolean;
    /** `item` never started: `because` did not finish, or the run was stopped (`because` null). */
    skipped: (item: T, because: string | null) => void;
}

type State = 'waiting' | 'running' | 'finished' | 'failed';

export async function runInOrder<T extends Ordered>(items: readonly T[], opts: OrderOptions<T>): Promise<void> {
    const state = new Map<string, State>(items.map((i) => [i.id, 'waiting']));
    const running = new Map<string, Promise<void>>();
    const waitsFor = (item: T): string[] => item.after.filter((id) => state.has(id) && id !== item.id);

    /** Agents whose wait can never end: told and marked, until no more follow. */
    const dropBlocked = (): void => {
        for (let changed = true; changed;) {
            changed = false;
            for (const item of items) {
                if (state.get(item.id) !== 'waiting') continue;
                const failed = waitsFor(item).find((id) => state.get(id) === 'failed');
                if (failed === undefined) continue;
                state.set(item.id, 'failed');
                opts.skipped(item, failed);
                changed = true;
            }
        }
    };

    const start = (item: T): void => {
        state.set(item.id, 'running');
        const done = opts.run(item)
            .then((ok) => { state.set(item.id, ok ? 'finished' : 'failed'); }, () => { state.set(item.id, 'failed'); })
            .finally(() => { running.delete(item.id); });
        running.set(item.id, done);
    };

    for (;;) {
        dropBlocked();
        if (!opts.stopped()) {
            for (const item of items) {
                if (opts.parallel > 0 && running.size >= opts.parallel) break;
                if (state.get(item.id) !== 'waiting') continue;
                if (waitsFor(item).every((id) => state.get(id) === 'finished')) start(item);
            }
        }
        if (!running.size) break;
        await Promise.race(running.values());
    }
    for (const item of items) if (state.get(item.id) === 'waiting') opts.skipped(item, null);
}
