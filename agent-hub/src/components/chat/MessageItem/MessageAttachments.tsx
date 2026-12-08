import { ExternalLink, PanelRight } from 'lucide-react';
import { resolveUrl } from './messageItemHelpers';
import { useStoredFileUrl } from '../storedFileScope';
import { CARD_NAME } from './FileCard';
import { openLibraryDocument } from './openLibraryDocument';
import SelectionChips from '../SelectionChips';
import { sentSelectionChips } from './sentSelection';
import { attachmentKey, isPreviewableName } from '../sideFile/fileVersions';
import { openFileBeside } from '../sideFile/sideFileEvents';
import useTranslation from '@/hooks/useTranslation';
import FileVersionsBadge from '../sources/FileVersionsBadge';
import { FileKindMark, fileKindOf } from '@/components/files/fileParts';
import type { ChatMessage } from './messageTypes';

interface ReadState { state?: string; pages?: number }
interface Attachment { type?: string; url?: string; content?: string; name?: string; documentId?: string; storageKey?: string; read?: ReadState }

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

/** An uploaded PDF or Office file whose original was kept: it opens in the panel beside the chat. */
const opensBeside = (att: Attachment): boolean => !att.documentId && isPreviewableName(att.name) && !!attachmentKey(att);

/** Open it beside the chat; where no chat shell takes it, its address in a new tab. */
const openBeside = (att: Attachment) => {
    if (!openFileBeside({ name: att.name as string }) && att.url) window.open(resolveUrl(att.url), '_blank', 'noopener');
};

/** The file's name (opens it beside the chat, or a link when it can be opened elsewhere) and what the chat could read of it. */
function AttachmentName({ att }: { att: Attachment }) {
    const { t } = useTranslation();
    const label = att.name || t('chat.msg.attachment', 'Attachment');
    const status = readLabel(att.read, t);
    const warn = att.read?.state === 'unreadable' || att.read?.state === 'pictures';
    const scoped = useStoredFileUrl();
    return (
        <div className="px-2 py-1.5 min-w-0">
            {opensBeside(att) ? (
                <button type="button" onClick={() => openBeside(att)} className={`font-medium hover:underline block max-w-[200px] text-left ${CARD_NAME}`} data-testid="attachment-name-open">{label}</button>
            ) : att.url ? (
                <a href={scoped(resolveUrl(att.url))} target="_blank" rel="noopener noreferrer" className={`font-medium hover:underline block max-w-[200px] ${CARD_NAME}`}>{label}</a>
            ) : (
                <span className={`font-medium block max-w-[200px] ${CARD_NAME}`}>{label}</span>
            )}
            {status && (
                <span className={`block text-[11px] ${warn ? 'text-[var(--warning)]' : ''}`} data-testid="attachment-read-state">{status}</span>
            )}
            {opensBeside(att) && <FileVersionsBadge name={att.name} version={1} />}
        </div>
    );
}

/** "Open" beside the chat for an uploaded PDF or Office file whose original was kept; elsewhere its address. */
function OpenBeside({ att }: { att: Attachment }) {
    const { t } = useTranslation();
    if (!opensBeside(att)) return null;
    const name = att.name as string;
    return (
        <button type="button" onClick={() => openBeside(att)} aria-label={t('chat_file_viewer.open_label', 'Open {name} beside the chat', { name })}
            className="flex items-center gap-1 px-2 py-1.5 font-medium hover:underline flex-shrink-0">
            <PanelRight size={12} aria-hidden="true" />
            {t('chat_file_viewer.open', 'Open')}
        </button>
    );
}

/** The objects a message was about, selected in a file beside the chat ("Slide 3 · Title"). */
function SentSelection({ msg, isUser }: { msg: ChatMessage; isUser: boolean }) {
    const { t } = useTranslation();
    const chips = sentSelectionChips(msg.fileSelection as Parameters<typeof sentSelectionChips>[0], t);
    if (!chips.length) return null;
    return <SelectionChips chips={chips} onBubble={isUser} className="mt-2" />;
}

/**
 * Under a message bubble: the objects it was about in a file beside the chat, and the attachment
 * chips. Renders nothing for a message with neither.
 */
const MessageAttachments = ({ msg, isUser, setLightboxImage }: { msg: ChatMessage; isUser: boolean; setLightboxImage: (img: string) => void }) => {
    const { t } = useTranslation();
    const attachments = Array.isArray(msg.attachments) ? msg.attachments as Attachment[] : [];
    const scoped = useStoredFileUrl();
    return (
    <>
    <SentSelection msg={msg} isUser={isUser} />
    {attachments.length > 0 && (
    <div className="mt-2 flex flex-wrap gap-2">
        {attachments.map((att: Attachment, i: number) => {
            const isImage = att.type?.startsWith('image/');
            const previewSrc = isImage ? (scoped(resolveUrl(att.url)) || att.content) : null;
            return (
                <div key={i} className={`rounded-lg overflow-hidden text-xs border flex items-center gap-1.5 ${isUser ? 'bg-white/10 border-white/20' : 'bg-[var(--bg-primary)] border-[var(--border-subtle)]'}`}>
                    {previewSrc ? (
                        <img src={previewSrc} alt={att.name} className="w-12 h-12 object-contain bg-[var(--bg-secondary)] flex-shrink-0 cursor-pointer" onClick={() => setLightboxImage(previewSrc)} />
                    ) : (
                        <span className="flex pl-1.5"><FileKindMark kind={fileKindOf(att.name)} small /></span>
                    )}
                    <AttachmentName att={att} />
                    {typeof att.documentId === 'string' && att.documentId && (
                        <button
                            type="button"
                            onClick={() => openLibraryDocument(att.documentId as string)}
                            aria-label={t('chat_file_steps.open_named', 'Open {name}', { name: att.name || t('chat.msg.attachment', 'Attachment') })}
                            className="flex items-center gap-1 px-2 py-1.5 font-medium hover:underline flex-shrink-0"
                        >
                            <ExternalLink size={12} aria-hidden="true" />
                            {t('chat.attachments.open_document', 'Open')}
                        </button>
                    )}
                    <OpenBeside att={att} />
                </div>
            );
        })}
    </div>
    )}
    </>
    );
};

export default MessageAttachments;
