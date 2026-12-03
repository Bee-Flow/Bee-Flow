/**
 * What a step says it was asked, in words, for the tools of the file feature and the document tools: the file
 * and the pages, nothing the model needed to send along (the operations, a slot, a snippet, ids). Any other
 * tool keeps the general lines of toolDetailText.ts.
 */
import type { TranslateFn } from '@/hooks/useTranslation';
import { isDocumentStep, isSkillStep } from './documentSteps';
import { isOfficeStep } from './officeSteps';
import { isPlainObject, str } from './stepText';

type Line = { label: string; value: string };

const FILE_LABEL: [string, string] = ['chat_steps.arg.file', 'File'];
const PAGES_LABEL: [string, string] = ['chat_steps.arg.pages', 'Pages'];

function fileLines(args: Record<string, unknown>, t: TranslateFn): Line[] {
    const file = isPlainObject(args.file) ? str(args.file.name) : str(args.file);
    const pages = str(args.pages) ?? (typeof args.pages === 'number' ? String(args.pages) : null);
    return [
        ...(file ? [{ label: t(FILE_LABEL[0], FILE_LABEL[1]), value: file }] : []),
        ...(pages ? [{ label: t(PAGES_LABEL[0], PAGES_LABEL[1]), value: pages }] : []),
    ];
}

/** The lines for a tool of this feature, or null for any other tool. */
export function askedFor(tool: string | undefined, args: unknown, t: TranslateFn): Line[] | null {
    if (!tool) return null;
    if (isOfficeStep(tool)) return fileLines(isPlainObject(args) ? args : {}, t);
    return isDocumentStep(tool) || isSkillStep(tool) ? [] : null;
}
