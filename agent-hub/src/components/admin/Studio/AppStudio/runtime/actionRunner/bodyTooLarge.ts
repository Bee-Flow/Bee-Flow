/**
 * The words for the server's 413 `body_too_large` (server appStudio/runBodyLimit.mts): which part
 * of what the action sends is too big, its size and the limit, in the viewer's language. In
 * Studio (the owner's draft) a second sentence says how to build it differently.
 */
import type { Translate } from './core';

export const BODY_TOO_LARGE = 'body_too_large';

/** Bytes as people read them: "80 KB", "2.1 MB". */
function sizeText(bytes: number): string {
    if (bytes >= 1000 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The sentence for a `body_too_large` answer, or null for any other answer. */
export function bodyTooLargeText(payload: Record<string, unknown> | null | undefined, tr: Translate, forOwner: boolean): string | null {
    if (!payload || payload.code !== BODY_TOO_LARGE) return null;
    const limit = num(payload.limit);
    const size = num(payload.bytes) ?? num(payload.total);
    if (limit === null || size === null) return typeof payload.error === 'string' ? payload.error : null;
    const params = { size: sizeText(size), max: sizeText(limit), name: typeof payload.name === 'string' ? payload.name : '' };
    let text: string;
    if (payload.part === 'vars' && params.name) text = tr('studio_apps_runtime.actions.too_large_var', 'The variable “{name}” is {size}; an action can send at most {max}.', params);
    else if (payload.part === 'formValues' && params.name) text = tr('studio_apps_runtime.actions.too_large_field', 'The form field “{name}” is {size}; an action can send at most {max}.', params);
    else if (payload.part === 'item') text = tr('studio_apps_runtime.actions.too_large_row', 'The row this action runs for is {size}; an action can send at most {max}.', params);
    else text = tr('studio_apps_runtime.actions.too_large_body', 'This action sends {size}; an action can send at most {max}.', { ...params, size: sizeText(num(payload.total) ?? size) });
    if (!forOwner) return text;
    return `${text} ${tr('studio_apps_runtime.actions.too_large_hint', 'Load long lists inside the action with a query step instead of keeping them in a variable, and keep photos and files as attachments.')}`;
}
