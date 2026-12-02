/**
 * The rule for a mailbox connector's `folder`: a name as the person sees it ("Postvak IN"), or a
 * path to a folder inside another ("Inbox/Orders"). It is looked up and sent to the provider as an
 * id, URL-encoded (services/email/mailFolders.mts), so it is never a URL segment of its own. Read
 * with string operations: no empty part, no "." or "..", no backslash or control character, at most
 * MAX_MAILBOX_FOLDER_LEN characters.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { MAX_MAILBOX_FOLDER_LEN } = nodeRequire('../../core/dataEngine/dataModel/connectorVocabulary') as { MAX_MAILBOX_FOLDER_LEN: number };

export function mailboxFolderErrors(folder: unknown, where: string): string[] {
    if (folder === undefined) return [];
    const ok = typeof folder === 'string' && folder.trim() !== '' && folder.length <= MAX_MAILBOX_FOLDER_LEN
        && ![...folder].some((ch) => (ch.codePointAt(0) ?? 0) < 32 || ch === '\\')
        && folder.split('/').every((part) => { const p = part.trim(); return p !== '' && p !== '.' && p !== '..'; });
    return ok ? [] : [`${where}.folder must be a folder or label name, or a path such as Inbox/Orders`];
}
