/**
 * The rows of the step list for the tools that work on a document of the library, and for the chat-skill
 * tools: a plain sentence for what happened ("Changed the text of the document", "Switched on a chat
 * skill"), never the slot, the snippet or the skill ids a call carries.
 */
import type { TranslateFn } from '@/hooks/useTranslation';
import { isPlainObject, say, str, type StepWords } from './stepText';

const DOCUMENT_STEPS: Record<string, [key: string, fallback: string]> = {
    document_read: ['chat_flow.tool_document_read', 'Read the document'],
    document_write: ['chat_flow.tool_document_write', 'Wrote the document'],
    document_edit: ['chat_flow.tool_document_edit', 'Edited the document'],
    document_download: ['chat_flow.tool_document_download', 'Prepared the document for download'],
    document_add_to_project: ['chat_flow.tool_document_add_to_project', 'Added the document to the project'],
    // A spreadsheet's bulk tools: what they did, never the value searched for or written (it may be a name).
    sheet_find: ['chat_flow.tool_sheet_find', 'Searched the spreadsheet'],
    sheet_replace: ['chat_flow.tool_sheet_replace', 'Replaced values in the spreadsheet'],
    sheet_query: ['chat_flow.tool_sheet_query', 'Read rows of the spreadsheet'],
    sheet_evaluate: ['chat_flow.tool_sheet_evaluate', 'Calculated in the spreadsheet'],
    sheet_fill_formula: ['chat_flow.tool_sheet_fill_formula', 'Filled a formula in the spreadsheet'],
    sheet_create_pivot: ['chat_flow.tool_sheet_create_pivot', 'Made a summary table in the spreadsheet'],
};

export const isDocumentStep = (name: string): boolean => Object.hasOwn(DOCUMENT_STEPS, name);

/** A slot edit says which part changed: the text, or the layout. */
function slotKey(name: string, args: unknown): [key: string, fallback: string] | null {
    const a = isPlainObject(args) ? args : {};
    if (name === 'document_edit') {
        return str(a.slot) === 'css'
            ? ['chat_file_steps.doc_edit_css_done', 'Changed the layout of the document']
            : ['chat_file_steps.doc_edit_body_done', 'Changed the text of the document'];
    }
    if (name === 'sheet_replace' && a.confirm !== true) return ['chat_flow.tool_sheet_replace_dry_run', 'Checked what to replace in the spreadsheet'];
    const onlyCss = typeof a.css === 'string' && a.bodyHtml === undefined && a.cells === undefined;
    return name === 'document_write' && onlyCss ? ['chat_file_steps.doc_write_css_done', 'Restyled the document'] : null;
}

/** The sentence for a document tool, or null when the tool is not one. */
export function documentStepTitle(name: string, args: unknown, t: TranslateFn | null): string | null {
    if (!isDocumentStep(name)) return null;
    const [key, fallback] = slotKey(name, args) ?? DOCUMENT_STEPS[name];
    return say(t, key, fallback);
}

const SKILL_STEPS: Record<string, StepWords> = {
    activate_session_skill: ['chat_file_steps.skill_activate_done', 'Switched on a chat skill', 'chat_file_steps.skill_activate_doing', 'Switching on a chat skill'],
    activate_skill: ['chat_file_steps.skill_activate_done', 'Switched on a chat skill', 'chat_file_steps.skill_activate_doing', 'Switching on a chat skill'],
    complete_session_skill: ['chat_file_steps.skill_complete_done', 'Finished a chat skill step', 'chat_file_steps.skill_complete_doing', 'Finishing a chat skill step'],
    publish_session_skill_to_library: ['chat_file_steps.skill_publish_done', 'Saved the skill to the library', 'chat_file_steps.skill_publish_doing', 'Saving the skill to the library'],
};

export const isSkillStep = (name: string): boolean => Object.hasOwn(SKILL_STEPS, name);

/** The sentence for a chat-skill tool, or null when the tool is not one. */
export function skillStepTitle(name: string, t: TranslateFn | null, running: boolean): string | null {
    if (!Object.hasOwn(SKILL_STEPS, name)) return null;
    const words = SKILL_STEPS[name];
    return running ? say(t, words[2], words[3]) : say(t, words[0], words[1]);
}
