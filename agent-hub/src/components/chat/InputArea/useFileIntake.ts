/**
 * Every way a file gets INTO the composer that is not a paste: the hidden file
 * input behind "Add photos & files", and a drag-and-drop onto the box.
 *
 * All of them funnel through one `processFiles`, which is also what
 * usePasteAttachments is handed — three entry points, one place that decides
 * what an attachment is (attachmentFiles.js). The drop zone's own leave
 * handler checks `contains(relatedTarget)` rather than counting enter/leave
 * pairs: dragging across a child element fires a leave for the parent, and a
 * naive handler drops the highlight halfway across its own box.
 *
 * The file input is cleared after every selection, so picking the SAME file
 * twice in a row still fires `change` the second time.
 *
 * Files another page handed to a new chat ("Ask Bee" with a filled-in
 * template, ../composerHandoff.ts) come in the same way, where `handoff` is set.
 */
import { useCallback, type Dispatch, type RefObject, type SetStateAction } from 'react';

import useTranslation from '@/hooks/useTranslation';
import { toast } from '@/components/shared/Toast';
import { buildAttachments, encodedSize, MAX_ATTACHMENT_MB, MAX_TURN_ATTACHMENT_MB } from './attachmentFiles';
import { useComposerHandoff } from '../composerHandoff';

export type ComposerAttachment = {
    name: string;
    type: string;
    size: number;
    content?: string;
    source?: string;
};

interface UseFileIntakeArgs {
    /** The files already in the composer: what they weigh counts against the message total. */
    attachments?: ComposerAttachment[];
    setAttachments: Dispatch<SetStateAction<ComposerAttachment[]>>;
    setIsDragOver: (value: boolean) => void;
    fileInputRef: RefObject<HTMLInputElement | null>;
    dropZoneRef: RefObject<HTMLElement | null>;
    /** This chat takes no files (incognito): every path in is refused here, the drop still consumed. */
    refuse?: boolean;
    /** This composer takes files handed to a new chat (a direct chat), with the line typed for them. */
    handoff?: { setInput: (text: string) => void } | null;
}

export default function useFileIntake({ attachments = [], setAttachments, setIsDragOver, fileInputRef, dropZoneRef, refuse = false, handoff = null }: UseFileIntakeArgs) {
    const { t } = useTranslation();
    const alreadyUsed = attachments.reduce((sum, a) => sum + encodedSize(a), 0);
    // Process files (shared between file input, drop, and paste)
    const processFiles = useCallback(async (files: File[]) => {
        if (refuse || files.length === 0) return;
        const newAttachments = await buildAttachments(files, file => {
            toast.error(t('chat.attachment_too_large', { name: file.name, limit: MAX_ATTACHMENT_MB }));
        }, {
            alreadyUsed,
            onOverTotal: file => toast.error(t('chat_files.too_large_together', { name: file.name, limit: MAX_TURN_ATTACHMENT_MB })),
            onUnreadable: file => toast.info(file.type === 'video/mp4'
                ? t('chat_files.astra_video')
                : t('chat_files.cannot_read_type', { name: file.name })),
        });

        if (newAttachments.length > 0) {
            setAttachments((prev: ComposerAttachment[]) => [...prev, ...newAttachments]);
        }
    }, [setAttachments, t, refuse, alreadyUsed]);
    useComposerHandoff(!!handoff && !refuse, (files, text) => { void processFiles(files); if (text) handoff?.setInput(text); });

    const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(e.target.files || []);
        await processFiles(files);
        if (fileInputRef.current) fileInputRef.current.value = '';
        // The picker closed: the person types the question about the file next (the focus was on the menu row,
        // gone with the menu).
        dropZoneRef.current?.querySelector('textarea')?.focus();
    };

    // ---- Drag & Drop ----
    const handleDragEnter = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragOver(true);
    }, [setIsDragOver]);

    const handleDragLeave = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        // Only set false if leaving the drop zone entirely
        if (dropZoneRef.current && !dropZoneRef.current.contains(e.relatedTarget as Node | null)) {
            setIsDragOver(false);
        }
    }, [setIsDragOver, dropZoneRef]);

    const handleDragOver = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
    }, []);

    const handleDrop = useCallback(async (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragOver(false);

        const files = Array.from(e.dataTransfer.files || []);
        if (files.length > 0) {
            await processFiles(files);
        }
    }, [processFiles, setIsDragOver]);

    return { processFiles, handleFileSelect, handleDragEnter, handleDragLeave, handleDragOver, handleDrop };
}
