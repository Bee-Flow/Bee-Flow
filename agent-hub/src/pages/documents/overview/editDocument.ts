// "Edit" on a Bee Flow document (a text, a sheet, a presentation, a designed document): a new regular chat with the
// document beside it, where the person says what should change and Bee makes it. On a phone the chat has no room
// beside it, so the document's own editor opens with its Bee panel. A document of a project starts its chat in the
// project.
import { editDocumentInChat } from '@/components/chat/documentHandoff';
import { openBeeNextTime } from '../editor/useBeeOpen';

const phone = (): boolean => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 767px)').matches;

export function editBeeFlowDocument(documentId: string, openEditor: () => void, projectId: string | null = null): void {
    if (phone()) {
        openBeeNextTime();
        openEditor();
        return;
    }
    editDocumentInChat(documentId, projectId);
}
