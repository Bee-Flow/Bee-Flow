import { validWorkspace } from '@shared/appDefinition/localFiles.mjs';
import type { UiStore } from '../uiState';
import { FileQueue } from './queue';
import type { ReadFile } from './types';

const sessions = new WeakMap<UiStore, Map<string, FileQueue>>();
function makeQueue(ui: UiStore, name: string) {
    let reader: ReturnType<typeof import('./inspect').createReader> | undefined;
    const read: ReadFile = async (...args) => {
        reader ??= (await import('./inspect')).createReader();
        return reader.read(...args);
    };
    return new FileQueue(read, summary => ui.publishFileSummary(name, summary), () => reader?.dispose());
}

function key(value: unknown): string {
    if (value == null || value === '') return 'files';
    if (!validWorkspace(value)) throw new TypeError('workspace');
    return value;
}

/** Never use an app id as the session key. Role previews, tests, visits in
 * different tabs and embedded apps must not see each other's file handles. */
export function workspace(ui: UiStore, value: unknown): FileQueue {
    const name = key(value);
    const queues = sessions.get(ui) ?? new Map<string, FileQueue>();
    let queue = queues.get(name);
    if (!queue) {
        queue = makeQueue(ui, name);
        queues.set(name, queue);
        sessions.set(ui, queues);
    }
    return queue;
}

export function clearWorkspaces(ui: UiStore) {
    for (const q of sessions.get(ui)?.values() ?? []) q.clear();
}
