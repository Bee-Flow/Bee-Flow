// "Edit" in an open document's bar: a new regular chat with the document beside it, where the person says what
// should change (or asks about it) and Bee does it. Beside a chat there is nothing to open, and on a phone the chat
// has no room beside it, so there is no Edit there.
import { editDocumentInChat } from '@/components/chat/documentHandoff';

export function isPhone(): boolean {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 767px)').matches;
}

export function editInChatAction(doc: { id: string; projectId?: string | null }, isPanel: boolean): (() => void) | undefined {
    if (isPanel || isPhone()) return undefined;
    return () => { void editDocumentInChat(doc.id, doc.projectId ?? null); };
}

/** The edit, after what was typed is saved (the chat reads the stored document). */
export function withSave(save: () => Promise<unknown>, edit: (() => void) | undefined): (() => void) | undefined {
    return edit && (() => { save().catch(() => undefined).finally(edit); });
}
