/**
 * The hand-over from the home composer to `/chat/new`: the draft is sent
 * there on mount, so whatever the composer held that is not a stored
 * preference (attached bases, the brain switch) has to travel in the route.
 *
 * The composer's files cannot: a route carries text, and a photo is a local
 * file. They are staged here instead, in memory, and taken ONCE by the new
 * chat that mounts next (takeNewChatFiles), which sends them with the draft.
 * Taking clears them, so a re-render, a Back and a later New chat cannot send
 * them again. Kept apart from Android's share hand-off (features/search
 * shareIntent), whose files wait in the composer instead of being sent.
 */

import type { Attachment } from './types';

let staged: Attachment[] = [];

/** What else the home composer held that the new chat has to start with. */
export interface NewChatExtras {
    /** The incognito chat switch was on. */
    incognito?: boolean;
    /** The Image switch was on for this first message. */
    createImage?: boolean;
    /** The document the chat is about. */
    document?: { id: string; kind?: string } | null;
    /** The project the chat draws on. */
    projectId?: string | null;
}

/** Where the home composer's send goes: the draft, plus what the composer held. */
export function newChatHref(draft: string, knowledgeBaseIds: readonly string[], memoryEnabled: boolean, extras: NewChatExtras = {}): string {
    const params: string[] = [];
    // A files-only send has no words: the files wait in stageNewChatFiles.
    if (draft) params.push(`draft=${encodeURIComponent(draft)}`);
    if (knowledgeBaseIds.length) params.push(`kb=${encodeURIComponent(knowledgeBaseIds.join(','))}`);
    if (!memoryEnabled) params.push('memory=off');
    if (extras.incognito) params.push('incognito=1');
    if (extras.createImage) params.push('image=1');
    // An incognito chat has no workspace next to it, and no project.
    if (extras.document && !extras.incognito) {
        params.push(`doc=${encodeURIComponent(extras.document.id)}`);
        if (extras.document.kind) params.push(`docKind=${extras.document.kind}`);
    }
    if (extras.projectId && !extras.incognito) params.push(`project=${encodeURIComponent(extras.projectId)}`);
    return params.length ? `/chat/new?${params.join('&')}` : '/chat/new';
}

/** The files the home composer sent, for the new chat about to open. Replaces anything staged before. */
export function stageNewChatFiles(files: readonly Attachment[]): void {
    staged = [...files];
}

/** The staged files, once: the next caller gets none. */
export function takeNewChatFiles(): Attachment[] {
    const files = staged;
    staged = [];
    return files;
}
