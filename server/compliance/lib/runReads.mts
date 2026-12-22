import { AsyncLocalStorage } from 'node:async_hooks';

// Share only explicit, read-only inputs of one sweep or configuration change.
// Another organisation, a manual retry or the next sweep always reads afresh.
type Scope = { orgId: string; reads: Map<unknown, Promise<unknown>> };
const current = new AsyncLocalStorage<Scope>();

export function withRunReads<T>(orgId: string, work: () => Promise<T>): Promise<T> {
    return current.run({ orgId, reads: new Map() }, work);
}

export function readForRun<T>(orgId: string, read: (id: string) => Promise<T>): Promise<T> {
    const run = current.getStore();
    if (!run || run.orgId !== orgId) return read(orgId);
    const existing = run.reads.get(read);
    if (existing) return existing as Promise<T>;
    const pending = read(orgId);
    run.reads.set(read, pending);
    return pending;
}
