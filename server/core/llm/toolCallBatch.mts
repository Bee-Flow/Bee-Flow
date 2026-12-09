/**
 * toolCallBatch.mts: the tool calls of ONE model round of llmClient.runToolLoop, executed and
 * turned into `tool` messages in the order the model asked for them.
 *
 * By default every call runs after the one before it, as the loop always did: a tool may change
 * state, and the next call may depend on that. A caller that knows a tool only reads (App Studio's
 * lookup_table) passes `concurrent(name)`: consecutive calls of such tools then run together, at
 * most TOOL_CALL_CONCURRENCY at a time. A call of any other tool is a barrier: the reads before it
 * finish first, and the ones after it start after it. The answer order never changes, and a tool
 * that throws becomes `Error: <message>` for that call only, as before.
 *
 * Why: a model that asks for several lookups in one round waited for the sum of their times; a
 * round now costs the slowest of them.
 */

type Obj = Record<string, unknown>;

export type BatchToolCall = { id?: string; function?: { name?: string; arguments?: unknown }; name?: string; input?: unknown };
export type ExecuteTool = (name: string, args: Obj) => Promise<unknown>;
export type ToolMessage = { role: 'tool'; tool_call_id: string | undefined; content: string };
export type BatchOptions = { concurrent?: ((name: string) => boolean) | null; limit?: number };

/** At most this many read-only calls of one round run at the same time. */
export const TOOL_CALL_CONCURRENCY = 4;

function nameOf(tc: BatchToolCall): string {
    return String(tc.function?.name || tc.name || '');
}

function argsOf(tc: BatchToolCall): Obj {
    const raw = tc.function?.arguments || tc.input;
    try {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        return parsed && typeof parsed === 'object' ? parsed as Obj : {};
    } catch {
        return {};
    }
}

async function runOne(tc: BatchToolCall, executeTool: ExecuteTool): Promise<ToolMessage> {
    let out: unknown;
    try {
        out = await executeTool(nameOf(tc), argsOf(tc));
    } catch (e) {
        out = `Error: ${(e as Error)?.message}`;
    }
    return { role: 'tool', tool_call_id: tc.id, content: typeof out === 'string' ? out : JSON.stringify(out) };
}

/** Run the calls at `indexes` with at most `limit` in flight, each answer in its own slot. */
async function runPool(calls: BatchToolCall[], indexes: number[], executeTool: ExecuteTool, limit: number, out: ToolMessage[]): Promise<void> {
    let next = 0;
    const worker = async (): Promise<void> => {
        while (next < indexes.length) {
            const i = indexes[next++];
            out[i] = await runOne(calls[i], executeTool);
        }
    };
    await Promise.all(Array.from({ length: Math.min(limit, indexes.length) }, worker));
}

/** The tool messages of one round, in the order of `calls`. */
export async function runToolCalls(calls: BatchToolCall[], executeTool: ExecuteTool, opts: BatchOptions = {}): Promise<ToolMessage[]> {
    const out: ToolMessage[] = new Array(calls.length);
    const concurrent = typeof opts.concurrent === 'function' ? opts.concurrent : null;
    const limit = Math.max(1, Math.floor(opts.limit ?? TOOL_CALL_CONCURRENCY));
    let group: number[] = [];
    for (let i = 0; i < calls.length; i++) {
        if (concurrent && concurrent(nameOf(calls[i]))) {
            group.push(i);
            continue;
        }
        if (group.length) await runPool(calls, group, executeTool, limit, out);
        group = [];
        out[i] = await runOne(calls[i], executeTool);
    }
    if (group.length) await runPool(calls, group, executeTool, limit, out);
    return out;
}
