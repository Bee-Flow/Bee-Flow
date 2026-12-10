import type { SseHandlerMap } from '../handlerTypes';
import { isPageRow } from '../../filePictureRows';

/**
 * Pages of a file the AI saw as pictures (view_file_pages), with the values Privacy Shield covered:
 * The user badge and the assistant's privacy breakdown see the same rows while streaming.
 */
export const filePicturesHandlers: SseHandlerMap = {
    file_pictures(ctx, data, ids) {
        const raw = (data as { rows?: unknown } | null)?.rows;
        // Kept as the server sent them, the shape the stored answer has too.
        const rows = Array.isArray(raw) ? raw.filter(isPageRow) : [];
        if (!rows.length) return;
        ctx.setMessages((prev) => prev.map((m) => {
            if (m.id === ids.userMsgId) return { ...m, filePictureRows: [...(Array.isArray(m.filePictureRows) ? m.filePictureRows : []), ...rows] };
            if (m.id === ids.assistantMsgId) {
                const info = m.tokenisationInfo;
                return { ...m, tokenisationInfo: { automatic: true, ...info, attachments: [...(info?.attachments ?? []), ...rows] } };
            }
            return m;
        }));
    },
};
