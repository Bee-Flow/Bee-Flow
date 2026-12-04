// "Edit" on a Bee Flow document (a text, a sheet, a presentation, a designed document): a regular chat with the
// document beside it, where the person says what should change and Bee makes it. On a phone the chat has no room
// beside it, so the document's own editor opens. A document of a project starts its chat in the project.
import { editDocumentInChat } from '@/components/chat/documentHandoff';
import { isPhone } from '../editor/editInChat';

export function editBeeFlowDocument(documentId: string, openEditor: () => void, projectId: string | null = null): void {
    if (isPhone()) {
        openEditor();
        return;
    }
    void editDocumentInChat(documentId, projectId);
}
