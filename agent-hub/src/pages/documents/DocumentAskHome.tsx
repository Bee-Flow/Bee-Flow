// The start of a chat opened with "Ask Bee" on a document: the page sits beside the chat, so the chat
// names it ("Asking about: …") and offers what people usually ask of a document, instead of the
// general home (greeting, four chips, recent chats), which is no help in a narrow column.

import { FileText, Scissors, Sparkles, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import { useDocumentView } from './documentQueries';

export interface DocumentAskHomeProps {
    documentId: string;
    /** The composer, under the heading. */
    children: ReactNode;
    /** A suggestion was chosen: its text is sent as the first message. */
    onAsk: (text: string) => void;
}

export default function DocumentAskHome({ documentId, children, onAsk }: DocumentAskHomeProps) {
    const { t } = useTranslation();
    const view = useDocumentView(documentId);
    const name = view.data?.document.name || t('documents.untitled', 'Untitled document');
    const suggestions: Array<{ id: string; icon: LucideIcon; text: string }> = [
        { id: 'summarise', icon: FileText, text: t('doc_library.ask.summarise', 'Summarise this document') },
        { id: 'shorten', icon: Scissors, text: t('doc_library.ask.shorten', 'Make it shorter') },
        { id: 'formal', icon: Sparkles, text: t('doc_library.ask.formal', 'Make the tone more formal') },
    ];
    return (
        <div className="mx-auto flex w-full max-w-[640px] flex-col gap-4 px-2" data-testid="document-ask-home">
            <div className="flex min-w-0 flex-col gap-1 text-center">
                <p className="m-0 flex min-w-0 items-center justify-center gap-2 text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)]" data-testid="document-ask-about">
                    <FileText size={16} aria-hidden="true" className="shrink-0" />
                    <span className="truncate">{t('doc_library.ask.about', 'Asking about: {name}', { name })}</span>
                </p>
                <h1 className="m-0 text-[length:var(--ui-text-xl)] font-semibold text-[var(--ui-text)]">{t('doc_library.ask.heading', 'Ask about this document')}</h1>
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('doc_library.ask.hint', 'Bee reads the page beside this chat. Ask a question, or start with one of these.')}</p>
            </div>
            {children}
            <ul className="m-0 flex list-none flex-wrap justify-center gap-2 p-0">
                {suggestions.map((s) => (
                    <li key={s.id}>
                        <button type="button" onClick={() => onAsk(s.text)} data-testid={`document-ask-${s.id}`}
                            className={cx('inline-flex items-center gap-2 rounded-full border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] px-3 py-1.5 text-[var(--ui-text)] hover:bg-[var(--ui-bg-subtle)]', TEXT_SM, FOCUS_RING)}>
                            <s.icon size={14} aria-hidden="true" />
                            {s.text}
                        </button>
                    </li>
                ))}
            </ul>
        </div>
    );
}
