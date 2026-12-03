// A Word, Excel or PowerPoint file still in the composer, kept on the server for as long as the panel shows it, so its
// picture can be made before the message is sent (server routes/filePreviewDrafts.mts: under the person's own drafts,
// swept after a day when nobody removed it). It is removed again when the panel stops showing it: the message was sent
// (the panel switches to the sent copy), the file was taken out, or the panel was closed.
import { useEffect, useState } from 'react';
import { createFileDraft, draftMimeOf, removeFileDraft } from '@/api/queries/filePreviews';

export interface FileDraft {
    /** The draft's storage key once it is kept; the preview routes take it like any key of the person's own. */
    key: string | null;
    /** It could not be kept (no storage, too large, refused): the panel says the file shows once sent. */
    failed: boolean;
}

export interface FileDraftApi {
    create: (blob: Blob, name: string) => Promise<string>;
    remove: (key: string) => Promise<void>;
}

const REAL: FileDraftApi = { create: createFileDraft, remove: removeFileDraft };

/** `blob` null: nothing to keep (a PDF is drawn from its own bytes, or the panel shows a sent file). */
export default function useFileDraft(blob: Blob | null, name: string, api: FileDraftApi = REAL): FileDraft {
    const wanted = !!blob && !!draftMimeOf(name);
    const [state, setState] = useState<{ blob: Blob | null; key: string | null; failed: boolean }>({ blob: null, key: null, failed: false });
    useEffect(() => {
        if (!wanted || !blob) return undefined;
        let alive = true;
        let kept: string | null = null;
        api.create(blob, name).then(
            (key) => {
                kept = key;
                if (alive) setState({ blob, key, failed: false });
                else void api.remove(key);
            },
            () => { if (alive) setState({ blob, key: null, failed: true }); },
        );
        return () => {
            alive = false;
            if (kept) void api.remove(kept);
        };
    }, [blob, name, wanted, api]);
    if (!wanted) return { key: null, failed: true };
    return state.blob === blob ? { key: state.key, failed: state.failed } : { key: null, failed: false };
}
