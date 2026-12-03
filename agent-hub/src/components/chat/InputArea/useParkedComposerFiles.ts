// Files another page handed to this chat (composerHandoff.ts): taken once when the composer mounts, added as
// attachments the same way a picked file is (buildAttachments), and the first one the panel can show is opened on
// the right from its own bytes. The cursor goes to the message box.
import { useEffect, useEffectEvent, type Dispatch, type SetStateAction } from 'react';
import { toast } from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { takeComposerFiles } from '../composerHandoff';
import { canOpenComposerFile, openComposerFile } from '../sideFile/openComposerFile';
import { buildAttachments, MAX_ATTACHMENT_MB } from './attachmentFiles';
import type { ComposerAttachment } from './useFileIntake';

interface Args {
    /** This composer takes files (not incognito, not a team chat). */
    enabled: boolean;
    setAttachments: Dispatch<SetStateAction<ComposerAttachment[]>>;
    /** Puts the cursor in the message box. */
    focus: () => void;
}

export default function useParkedComposerFiles({ enabled, setAttachments, focus }: Args): void {
    const { t } = useTranslation();
    const take = useEffectEvent(async () => {
        const files = takeComposerFiles();
        if (!files) return;
        const added = await buildAttachments(files, (file) => toast.error(t('chat.attachment_too_large', { name: file.name, limit: MAX_ATTACHMENT_MB })));
        if (!added.length) return;
        setAttachments((prev) => [...prev, ...added]);
        const shown = added.find((a) => canOpenComposerFile(a));
        if (shown) openComposerFile(shown);
        focus();
    });
    useEffect(() => { if (enabled) void take(); }, [enabled]);
}
