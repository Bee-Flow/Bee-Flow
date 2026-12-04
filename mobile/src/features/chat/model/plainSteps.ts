/**
 * The steps a chat takes most, as a plain sentence in the reader's language instead of the tool's own name
 * ("Agent Search", "Create Word Document"): what was done, and what is being done while it runs (the web's
 * toolSteps.ts plainStepTitle, pinned by plainSteps.lockstep.test.ts).
 */

import type { TranslateFn } from '@/core/i18n';

type PlainWords = readonly [done: string, doneFallback: string, doing: string, doingFallback: string];

const PLAIN_STEPS: Readonly<Record<string, PlainWords>> = {
    agent_search: ['chat_steps.did.search', 'Searched the internet', 'chat_steps.doing.search', 'Searching the internet'],
    read_url: ['chat_steps.did.read_url', 'Read a web page', 'chat_steps.doing.read_url', 'Reading a web page'],
    browse_web: ['chat_steps.did.browse', 'Opened a website', 'chat_steps.doing.browse', 'Opening a website'],
    create_word_document: ['chat_steps.did.word', 'Made a Word document', 'chat_steps.doing.word', 'Making a Word document'],
    create_spreadsheet: ['chat_steps.did.excel', 'Made an Excel file', 'chat_steps.doing.excel', 'Making an Excel file'],
    create_presentation: ['chat_steps.did.slides', 'Made a presentation', 'chat_steps.doing.slides', 'Making a presentation'],
    create_document: ['chat_steps.did.document', 'Made a document', 'chat_steps.doing.document', 'Making a document'],
    generate_image: ['chat_steps.did.image', 'Made an image', 'chat_steps.doing.image', 'Making an image'],
    crop_image: ['chat_gallery.step_crop_done', 'Cropped an image', 'chat_gallery.step_crop_doing', 'Cropping an image'],
    memory_search: ['chat_steps.did.memory_search', 'Looked in memory', 'chat_steps.doing.memory_search', 'Looking in memory'],
    memory_remember: ['chat_steps.did.memory_remember', 'Remembered this', 'chat_steps.doing.memory_remember', 'Remembering this'],
};

/** The names with a plain sentence, for the lockstep test. */
export const PLAIN_STEP_NAMES: readonly string[] = Object.keys(PLAIN_STEPS);

/** A plain sentence for a common step, or null for a tool that keeps its own name. `running`: said as going on. */
export function plainStepTitle(name: string | null | undefined, t: TranslateFn | null | undefined, running = false): string | null {
    const words = name ? PLAIN_STEPS[name] : undefined;
    if (!words) return null;
    const [key, fallback] = running ? [words[2], words[3]] : [words[0], words[1]];
    return t ? t(key, fallback) : fallback;
}
