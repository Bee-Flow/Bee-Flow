import type { SseHandlerMap } from '../handlerTypes';
import { isPageRow } from '../../filePictureRows';

/**
 * Pages of a file the AI saw as pictures (view_file_pages), with the values Privacy Shield covered:
 * the rows go on the user message of the turn, where its trust row shows them.
 */
export const filePicturesHandlers: SseHandlerMap = {
    file_pictures(ctx, data, ids) {
        const raw = (data as { rows?: unknown } | null)?.rows;
        // Kept as the server sent them, the shape the stored answer has too.
        const rows = Array.isArray(raw) ? raw.filter(isPageRow) : [];
        if (!rows.length) return;
        ctx.setMessages((prev) => prev.map((m) => (m.id === ids.userMsgId
            ? { ...m, filePictureRows: [...(Array.isArray(m.filePictureRows) ? m.filePictureRows : []), ...rows] }
            : m)));
    },
};
