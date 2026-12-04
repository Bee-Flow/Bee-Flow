/**
 * The real collaborators of the library file routes that reach a conversation (usecases/files/libraryFileChat.mts):
 * the direct-chat store read and written with this request's encryption key, a new regular chat, the project role.
 */
import { createRequire } from 'node:module';
import type { Request } from 'express';
import { askAboutLibraryFile, type LibraryChatDeps } from '../../usecases/files/libraryFileChat.mts';
import type { BlankFileDeps } from '../../usecases/files/libraryBlankFile.mts';
import { blankOfficeBytes } from '../../usecases/files/blankOfficeFile.mts';
import type { OfficeStorage } from '../../core/documents/officeFileVersions.mts';
import { realConversations } from '../filePreviews.mts';

const nodeRequire = createRequire(import.meta.url);

interface AgentStore {
    createDirectConversation(userId: string, modelTier?: string, knowledgeBaseIds?: string[], projectId?: string | null): Promise<{ id: string }>;
    updateDirectConversationTitle(id: string, title: string, userId: string): Promise<unknown>;
    getDirectConversation(id: string, userId: string, o: Record<string, unknown>): Promise<{ title?: string | null } | null>;
}

/** Whether the person may add to the project: an editor or its owner, in the project's organisation. */
async function mayAddToProject(userId: string, projectId: string): Promise<boolean> {
    const { projectRoleOf, canEditAs } = nodeRequire('../../stores/lib/projectRole.js') as { projectRoleOf(u: string, p: string): Promise<string | null>; canEditAs(r: string | null): boolean };
    if (!canEditAs(await projectRoleOf(userId, projectId))) return false;
    const project = await (nodeRequire('../../stores/projectStore.js') as { getProject(id: string): Promise<Record<string, unknown> | null> }).getProject(projectId);
    if (!project) return false;
    const projectOrg = nodeRequire('../../projects/projectOrg.js') as { projectOrgOf(p: Record<string, unknown>): Promise<string>; belongsToProjectOrg(u: string, org: string): Promise<boolean> };
    return projectOrg.belongsToProjectOrg(userId, await projectOrg.projectOrgOf(project));
}

export function makeLibraryChatDeps(req: Request, files: LibraryChatDeps['files']): LibraryChatDeps {
    const agentStore = (): AgentStore => nodeRequire('../../stores/agentStore.js') as AgentStore;
    const encryptionKey = (req.session as unknown as { encryptionKey?: string | null })?.encryptionKey || null;
    const limits = (nodeRequire('../../core/documents/ooxml/limits.mts') as typeof import('../../core/documents/ooxml/limits.mts')).officeEditLimits();
    return {
        ...realConversations(req),
        files,
        createConversation: async (userId, projectId, title) => {
            const { id } = await agentStore().createDirectConversation(userId, 'fast', [], projectId);
            await agentStore().updateDirectConversationTitle(id, title, userId);
            return id;
        },
        // The "From chat …" line of a saved file: a chat nobody named reads as "new chat" in the person's language.
        conversationTitle: async (id, userId) => {
            const conv = await agentStore().getDirectConversation(id, userId, { restore: false, encryptionKey }).catch(() => null);
            if (!conv) return null;
            const { personLocale } = nodeRequire('../../i18n/personLocale.mts') as typeof import('../../i18n/personLocale.mts');
            const { shownChatTitle } = nodeRequire('../../core/conversation/shownChatTitle.mts') as typeof import('../../core/conversation/shownChatTitle.mts');
            return shownChatTitle(conv.title, await personLocale(req, userId));
        },
        mayAddToProject,
        documentFingerprint: async (documentId, userId) => {
            const doc = await (nodeRequire('../../stores/documentStore.js') as { getDocument(id: string, userId: string): Promise<Record<string, unknown> | null> }).getDocument(documentId, userId).catch(() => null);
            if (!doc) return null;
            const { documentFingerprint } = nodeRequire('../../core/documents/chatFileVersion.mts') as typeof import('../../core/documents/chatFileVersion.mts');
            return documentFingerprint(doc as Parameters<typeof documentFingerprint>[0]).catch(() => null);
        },
        storage: nodeRequire('../../stores/storageStore.js') as OfficeStorage,
        limits: { maxFileBytes: limits.maxFileBytes, maxVersions: limits.maxVersions },
    };
}

/** The real collaborators of "New" → an empty file and its chat (usecases/files/libraryBlankFile.mts). */
export function makeBlankFileDeps(files: LibraryChatDeps['files'] & Pick<BlankFileDeps['files'], 'holdBlank' | 'untouchedBlanks' | 'archiveBlank'>, chat: LibraryChatDeps): BlankFileDeps {
    const { deleteDocumentForGood } = nodeRequire('../../usecases/documentDelete.mts') as { deleteDocumentForGood(id: string, userId: string): Promise<unknown> };
    const agentStore = nodeRequire('../../stores/agentStore.js') as { deleteDirectConversation(id: string, userId: string): Promise<unknown> };
    return {
        files,
        build: blankOfficeBytes,
        ask: (input) => askAboutLibraryFile(input, chat),
        mayAddToProject: chat.mayAddToProject,
        deleteForGood: (id, userId) => deleteDocumentForGood(id, userId),
        deleteConversation: (id, userId) => agentStore.deleteDirectConversation(id, userId),
    };
}
