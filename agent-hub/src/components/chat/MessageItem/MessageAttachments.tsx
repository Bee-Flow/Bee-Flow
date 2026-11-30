import { ExternalLink } from 'lucide-react';
import { resolveUrl } from './messageItemHelpers';
import { openLibraryDocument } from './openLibraryDocument';
import useTranslation from '@/hooks/useTranslation';
import type { ChatMessage } from './messageTypes';

interface ReadState { state?: string; pages?: number }
interface Attachment { type?: string; url?: string; content?: string; name?: string; documentId?: string; read?: ReadState }

/** What the chat could read of a file, as the chip says it; null when the server did not say. */
function readLabel(read: ReadState | undefined, t: ReturnType<typeof useTranslation>['t']): string | null {
    switch (read?.state) {
        case 'read':
            if (read.pages === 1) return t('chat_files.read_one_page', 'Read 1 page');
            return read.pages ? t('chat_files.read_pages', 'Read {pages} pages', { pages: read.pages }) : t('chat_files.read', 'Read');
        case 'scan': return t('chat_files.scan', 'Scan read');
        case 'pictures': return t('chat_files.pictures', 'Seen as pictures only');
        case 'unreadable': return t('chat_files.unreadable', "Couldn't be read");
        default: return null;
    }
}

/** The file's name (a link when it can be opened) and what the chat could read of it. */
function AttachmentName({ att }: { att: Attachment }) {
    const { t } = useTranslation();
    const label = att.name || t('chat.msg.attachment', 'Attachment');
    const status = readLabel(att.read, t);
    const warn = att.read?.state === 'unreadable' || att.read?.state === 'pictures';
    return (
        <div className="px-2 py-1.5 min-w-0">
            {att.url ? (
                <a href={resolveUrl(att.url)} target="_blank" rel="noopener noreferrer" className="font-medium hover:underline truncate block max-w-[200px]">{label}</a>
            ) : (
                <span className="font-medium truncate block max-w-[200px]">{label}</span>
            )}
            {status && (
                <span className={`block text-[11px] ${warn ? 'text-[var(--warning)]' : 'opacity-70'}`} data-testid="attachment-read-state">{status}</span>
            )}
        </div>
    );
}

/**
 * The attachment chips under a message bubble. Lifted verbatim out of
 * MessageItem/index.jsx — the caller still owns the
 * `msg.attachments && msg.attachments.length > 0` gate.
 */
const MessageAttachments = ({ msg, isUser, setLightboxImage }: { msg: ChatMessage; isUser: boolean; setLightboxImage: (img: string) => void }) => {
    const { t } = useTranslation();
    return (
    <div className="mt-2 flex flex-wrap gap-2">
        {(msg.attachments as Attachment[]).map((att: Attachment, i: number) => {
            const isImage = att.type?.startsWith('image/');
            const previewSrc = isImage ? (resolveUrl(att.url) || att.content) : null;
            return (
                <div key={i} className={`rounded-lg overflow-hidden text-xs border flex items-center gap-1.5 ${isUser ? 'bg-white/10 border-white/20' : 'bg-[var(--bg-primary)] border-[var(--border-subtle)]'}`}>
                    {previewSrc && (
                        <img src={previewSrc} alt={att.name} className="w-12 h-12 object-cover flex-shrink-0 cursor-pointer" onClick={() => setLightboxImage(previewSrc)} />
                    )}
                    <AttachmentName att={att} />
                    {typeof att.documentId === 'string' && att.documentId && (
                        <button
                            type="button"
                            onClick={() => openLibraryDocument(att.documentId as string)}
                            aria-label={t('chat.attachments.open_document_label', 'Open {name} as a document', { name: att.name || t('chat.msg.attachment', 'Attachment') })}
                            className="flex items-center gap-1 px-2 py-1.5 font-medium hover:underline flex-shrink-0"
                        >
                            <ExternalLink size={12} aria-hidden="true" />
                            {t('chat.attachments.open_document', 'Open')}
                        </button>
                    )}
                </div>
            );
        })}
    </div>
    );
};

export default MessageAttachments;
