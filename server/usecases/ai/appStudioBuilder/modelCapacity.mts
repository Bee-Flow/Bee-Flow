/** A provider may accept fewer simultaneous streams than a team has parts.
 * Start normally. Each 429 lowers the ceiling below the number then in
 * flight, down to one. Queue subsequent attempts in order for this provider
 * and run only. Work already accepted by the provider can continue.
 * The normal retry policy still decides whether a request can be replayed. */
type Attempt = () => Promise<void>;
type Schedule = (attempt: Attempt, onQueue?: () => void) => Promise<void>;
const runs = new WeakMap<AbortSignal, Map<string, Schedule>>();

export function modelBusy(error: unknown) {
    if (!error || typeof error !== 'object') return false;
    const { status, statusCode, message } = error as { status?: unknown; statusCode?: unknown; message?: unknown };
    const code = status ?? statusCode;
    if (typeof code === 'number') return code === 429;
    return typeof message === 'string' && /(?:^|\b(?:error|status|http)\s*[:=]?\s*)429\b/i.test(message);
}

function providerSchedule(signal: AbortSignal): Schedule {
    let active = 0;
    let capacity = Infinity;
    const waiting: Array<{ start: () => void; reject: (reason: unknown) => void }> = [];
    signal.addEventListener('abort', () => {
        for (const item of waiting.splice(0)) item.reject(signal.reason);
    }, { once: true });

    async function run(attempt: Attempt) {
        active++;
        try {
            signal.throwIfAborted();
            await attempt();
        } catch (error) {
            if (modelBusy(error)) capacity = Math.min(capacity, Math.max(1, active - 1));
            throw error;
        } finally {
            active--;
            if (active < capacity) waiting.shift()?.start();
        }
    }

    return (attempt, onQueue) => new Promise<void>((resolve, reject) => {
        signal.throwIfAborted();
        const start = () => { void run(attempt).then(resolve, reject); };
        if (active < capacity) return start();
        onQueue?.();
        signal.throwIfAborted();
        waiting.push({ start, reject });
    });
}

/** The team shares its own cancellation signal, including budget stops.
 * No provider credentials, URLs or customer identifiers are used as keys. */
export function teamSchedule(signal: AbortSignal, provider: string, waiting?: (value: boolean) => void): Schedule {
    const providers = runs.get(signal) ?? new Map<string, Schedule>();
    runs.set(signal, providers);
    const schedule = providers.get(provider) ?? providerSchedule(signal);
    providers.set(provider, schedule);
    if (!waiting) return schedule;
    // The queue is shared. Only notify the row that owns this attempt.
    return attempt => {
        let queued = false;
        const resume = () => {
            if (!queued) return;
            queued = false;
            waiting(false);
        };
        return schedule(() => {
            resume();
            return attempt();
        }, () => {
            queued = true;
            waiting(true);
        }).finally(resume);
    };
}
