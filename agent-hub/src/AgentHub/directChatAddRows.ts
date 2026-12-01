import { FileText, Globe } from 'lucide-react';
import type { ComposerAddRow, ComposerPicker } from '../components/chat/InputArea/composerTools';

type Translate = (key: string, fallback: string) => string;

/**
 * The direct chat's own rows in the composer's "+" menu: "From Documents" and, with the webpages
 * licence, "A webpage". Each opens its picker beside the menu, a step to the right of "Add from Bee Flow",
 * with its search on top; opening one closes the other. Incognito offers neither: both open something stored
 * next to the chat.
 */
export function directChatAddRows({ t, incognito, documents, webpages }: {
    t: Translate;
    incognito: boolean;
    documents: ComposerPicker;
    /** Null without the webpages licence. */
    webpages: ComposerPicker | null;
}): ComposerAddRow[] {
    if (incognito) return [];
    return [
        {
            id: 'add-document', icon: FileText,
            label: t('chat_state.add_document', 'From Documents'),
            hint: t('chat.documents_picker_hint', 'The AI only reads the document you open here.'),
            onSelect: () => documents.onOpenChange(true),
            picker: documents,
        },
        ...(webpages ? [{
            id: 'add-webpage', icon: Globe,
            label: t('chat_state.add_webpage', 'A webpage'),
            hint: t('chat_state.add_webpage_hint', 'Open one of your webpages next to the chat'),
            onSelect: () => webpages.onOpenChange(true),
            picker: webpages,
        }] : []),
    ];
}
