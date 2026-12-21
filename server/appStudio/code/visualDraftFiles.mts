/**
 * Read the proposal's immutable blobs while the app's working files stay on
 * the saved version. Recheck that version even between two compiler passes.
 */
import { sha256Of, treeHashOf, type CodeStore } from '../../stores/studioAppCode/codeStore.mts';
import { defaultCodeStore, pinnedTree } from './codeTree.mts';
import { visualDraft } from './visualDraft.mts';

export class OutdatedProject extends Error {
    constructor() { super('The project changed. Read the latest version and submit the changes together.'); }
}

type Wrap = { appId?: string | null; def: Record<string, unknown> };

export function proposalFiles(wrap: Wrap, store = defaultCodeStore()): CodeStore {
    const draft = visualDraft(wrap);
    if (!draft) return store;
    const source = pinnedTree(draft.original) ?? treeHashOf([]);
    async function listFiles(appId: string) {
        const working = await store.listFiles(appId);
        if (appId !== wrap.appId || treeHashOf(working) !== source) throw new OutdatedProject();
        const files = draft?.files ?? working;
        if (treeHashOf(files) !== (pinnedTree(wrap.def) ?? treeHashOf([]))) throw new OutdatedProject();
        return files;
    }
    async function readFile(appId: string, path: string) {
        const file = (await listFiles(appId)).find(f => f.path === path);
        if (!file) return null;
        const blob = await store.getBlob(appId, file.sha256);
        if (!blob || sha256Of(blob) !== file.sha256) throw new OutdatedProject();
        return { ...file, text: blob.toString('utf8') };
    }
    return { ...store, listFiles, readFile };
}
