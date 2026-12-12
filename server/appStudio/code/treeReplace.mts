/**
 * The working tree of an app replaced by a set of files, all or nothing (the import of an archive,
 * codeTools.mts importCode). The files it holds now are read first; the incoming files are written
 * through the same path as a write (codeTree.mts writeCodeFile, origin "import", within the byte
 * budget) and the files they do not have are removed. When a write fails, the tree is put back as
 * it was: every file it had, with its text, and nothing else.
 */

import { defaultCodeStore, writeCodeFile, type CodeCtx, type CodePartFile } from './codeTree.mts';
import type { FileOrigin } from '../../stores/studioAppCode/codeStore.mts';

/** Null when the tree is replaced; else why not (and the tree is as it was). */
export async function replaceTree(ctx: CodeCtx, files: CodePartFile[]): Promise<string | null> {
    const store = ctx.store || defaultCodeStore();
    const before: Array<CodePartFile & { origin: FileOrigin }> = [];
    for (const f of await store.listFiles(ctx.appId)) {
        const file = await store.readFile(ctx.appId, f.path);
        if (file) before.push({ path: f.path, text: file.text, origin: f.origin });
    }
    const incoming = new Set(files.map((f) => f.path));
    let problem: string | null = null;
    // Removed first, so the byte budget counts the incoming tree, not both.
    for (const f of before) if (!incoming.has(f.path)) await store.deleteFile(ctx.appId, f.path);
    for (const f of files) {
        const out = await writeCodeFile(ctx, f.path, f.text, { origin: 'import' });
        if (!out.ok) { problem = `${f.path}: ${'error' in out ? out.error : 'it changed while importing'}`; break; }
    }
    if (!problem) return null;
    const had = new Set(before.map((f) => f.path));
    for (const f of await store.listFiles(ctx.appId)) if (!had.has(f.path)) await store.deleteFile(ctx.appId, f.path);
    for (const f of before) await store.writeFile({ orgId: ctx.orgId, appId: ctx.appId, path: f.path, text: f.text, userId: ctx.userId, origin: f.origin });
    return problem;
}
