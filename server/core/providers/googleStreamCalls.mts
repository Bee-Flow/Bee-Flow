/**
 * Hold function calls until GenerateContent finishes normally. A cancelled
 * edit never releases a buffered write. Real provider metadata stays bound
 * to its own call. A separate signature-only thought next to the first
 * call can span two chunks. Do not retain token deltas, media or raw parts.
 */
import { randomUUID } from 'node:crypto';

type Part = {
    thought?: boolean;
    thoughtSignature?: string;
    thought_signature?: string;
    functionCall?: { name?: string; args?: unknown };
};

type BufferedCall = { id: string; name: string; input: unknown; thought_signature?: string };

export class GoogleStreamCalls {
    private previousSignature?: string;
    private previousWasFirstCall = false;
    private calls: BufferedCall[] = [];

    add(part: Part): void {
        const signature = part.thoughtSignature || part.thought_signature;
        const call = part.functionCall;
        if (call?.name) {
            const adjacent = !this.calls.length ? this.previousSignature : undefined;
            this.calls.push({
                id: 'call_' + randomUUID(), name: call.name, input: call.args ?? {},
                thought_signature: signature || adjacent,
            });
        } else if (this.previousWasFirstCall && part.thought && signature) {
            this.calls[0].thought_signature ??= signature;
        }
        this.previousSignature = !call && part.thought ? signature : undefined;
        this.previousWasFirstCall = !!call?.name && this.calls.length === 1;
    }

    complete(send: (event: 'tool_use', call: BufferedCall) => void, signal?: AbortSignal): void {
        for (const call of this.calls) {
            if (signal?.aborted) break;
            send('tool_use', call);
        }
        this.calls = [];
    }
}
