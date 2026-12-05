/**
 * The rows of the calls that read an earlier file of the chat again, and what picture calls say beside their title
 * (the web's chatToolCallDisplay.ts fileStepRow, imageStepDetail and fileStepArgs; pinned by
 * toolDisplay.lockstep.test.ts).
 *
 * `read_file` (and `read_attachment`, its earlier name, still in stored chats) says which file and which pages, a
 * search keeps its query as the detail, and `view_image` says which picture was looked at again.
 */

import type { TranslateFn } from '@/core/i18n';

import { say } from './officeSteps';
import type { ToolActivity } from './types';

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

const FILE_READ_TOOLS = new Set(['read_file', 'read_attachment']);

/** Whether a call reads an earlier file or looks at a picture of the chat again. */
export const isFileStep = (name: string): boolean => FILE_READ_TOOLS.has(name) || name === 'view_image';

const isImageAsset = (value: string | null): boolean => value?.startsWith('asset:') === true;

/** The row of a file-reading call, or null when it names no file. `detailOf` writes the search line. */
export function fileStepRow(
    name: string,
    args: unknown,
    t: TranslateFn | null | undefined,
    detailOf: (args: Record<string, unknown>) => string,
): { title: string; detail: string } | null {
    const a = isPlainObject(args) ? args : {};
    const file = str(a.name);
    if (!file) return null;
    if (name === 'view_image') return { title: say(t, 'chat_files.step_view_image', 'Looked at {name} again', { name: file }), detail: '' };
    const raw = str(a.pages) || (typeof a.pages === 'number' ? String(a.pages) : null);
    if (raw) {
        const shown = raw.split('-').map((p) => p.trim()).join('–');
        return shown.includes('–')
            ? { title: say(t, 'chat_files.step_read_pages', 'Read pages {pages} of {name}', { pages: shown, name: file }), detail: '' }
            : { title: say(t, 'chat_files.step_read_page', 'Read page {page} of {name}', { page: shown, name: file }), detail: '' };
    }
    const query = str(a.query);
    if (query) return { title: say(t, 'chat_files.step_search', 'Searched {name}', { name: file }), detail: detailOf({ query }) };
    return { title: say(t, 'chat_files.step_read', 'Read {name}', { name: file }), detail: '' };
}

/** The name of a picture a call made or cropped, or the one it was cut from; '' for none, null for any other tool. */
export function imageStepDetail(tool: ToolActivity): string | null {
    if (tool.name !== 'crop_image' && tool.name !== 'generate_image') return null;
    const result = tool.result ?? null;
    const filename = isPlainObject(result) ? str(result.filename) : null;
    const args = isPlainObject(tool.args) ? tool.args : {};
    const image = str(args.image);
    return filename || str(tool.filename) || str(args.filename) || (!isImageAsset(image) ? image : null) || '';
}

/** A `view_image` call by an `asset:` name shows the file the answer says it was. */
export function fileStepArgs(tool: ToolActivity): Record<string, unknown> | undefined {
    if (tool.name !== 'view_image' || !isImageAsset(str(tool.args?.name))) return tool.args;
    const result = tool.result ?? null;
    return { ...tool.args, name: (isPlainObject(result) ? str(result.filename) : null) || str(tool.filename) };
}
