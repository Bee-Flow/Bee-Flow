/**
 * The code agent of a team run writes the files of the app's code as it works (a file is stored
 * when a tool writes it; only what the definition pins and declares waits in the agent's draft).
 * An agent that is stopped, fails, or whose part does not land must leave the app as it found it,
 * so its files are put back:
 *
 *   const kept = await keepCode(appId);         before the agent starts: the tree as it is
 *   await putCodeBack(kept, { orgId, userId }); when its work did not land: the tree is that again
 *
 * Put back whole, as the code of an imported archive replaces a tree (appStudio/code/codeTree.mts):
 * a file the agent added goes, a file it changed or removed is written again as it was. The code
 * agent holds the code of the run alone (./ownership.mts `code:*`), so no other agent of the run
 * has written a file in between.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

/** The part of the code store this needs (stores/studioAppCode). */
export interface CodeFiles {
    listFiles(appId: string): Promise<Array<{ path: string }>>;
    readFile(appId: string, path: string): Promise<{ text: string } | null>;
    writeFile(input: { orgId: string | null; appId: string; path: string; text: string; userId: string | null; origin: string }): Promise<unknown>;
    deleteFile(appId: string, path: string): Promise<unknown>;
}

export interface KeptCode {
    appId: string;
    files: Map<string, string>;
    store: CodeFiles;
}

function defaultStore(): CodeFiles {
    return (nodeRequire('../../../../appStudio/code/codeTree.mts') as { defaultCodeStore: () => CodeFiles }).defaultCodeStore();
}

async function read(store: CodeFiles, appId: string): Promise<Map<string, string>> {
    const files = new Map<string, string>();
    for (const f of await store.listFiles(appId)) {
        const file = await store.readFile(appId, f.path);
        if (file) files.set(f.path, file.text);
    }
    return files;
}

/** The files of the app's code as they are now. */
export async function keepCode(appId: string, store: CodeFiles = defaultStore()): Promise<KeptCode> {
    return { appId, files: await read(store, appId), store };
}

/** Make the files what they were when they were kept. Answers the paths it put back or removed. */
export async function putCodeBack(kept: KeptCode, who: { orgId: string | null; userId: string | null }): Promise<string[]> {
    const { appId, store } = kept;
    const now = await read(store, appId);
    const changed: string[] = [];
    for (const path of now.keys()) {
        if (kept.files.has(path)) continue;
        await store.deleteFile(appId, path);
        changed.push(path);
    }
    for (const [path, text] of kept.files) {
        if (now.get(path) === text) continue;
        await store.writeFile({ orgId: who.orgId, appId, path, text, userId: who.userId, origin: 'ai' });
        changed.push(path);
    }
    return changed;
}
