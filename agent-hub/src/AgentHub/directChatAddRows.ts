import { FileText, Globe } from 'lucide-react';
import type { ComposerAddRow } from '../components/chat/InputArea/composerTools';

type Translate = (key: string, fallback: string) => string;

/**
 * The direct chat's own rows in the composer's "+" menu: "From Documents" and, with the webpages
 * licence, "A webpage". Each opens its picker above the composer and closes the other one.
 * Incognito offers neither: both open something stored next to the chat.
 */
export function directChatAddRows({ t, incognito, webpages, openDocuments, openWebpages }: {
    t: Translate;
    incognito: boolean;
    webpages: boolean;
    openDocuments: () => void;
    openWebpages: () => void;
}): ComposerAddRow[] {
    if (incognito) return [];
    return [
        {
            id: 'add-document', icon: FileText,
            label: t('chat_state.add_document', 'From Documents'),
            hint: t('chat.documents_picker_hint', 'The AI only reads the document you open here.'),
            onSelect: openDocuments,
        },
        ...(webpages ? [{
            id: 'add-webpage', icon: Globe,
            label: t('chat_state.add_webpage', 'A webpage'),
            hint: t('chat_state.add_webpage_hint', 'Open one of your webpages next to the chat'),
            onSelect: openWebpages,
        }] : []),
    ];
}
