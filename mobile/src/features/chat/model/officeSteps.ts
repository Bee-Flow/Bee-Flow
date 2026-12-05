/**
 * The rows of the step list for working on a file of the chat, in a person's words: looking into it, changing it
 * (office_edit, per kind of change, a PDF's page operations included), looking at its pages, taking its pictures out,
 * opening it beside the chat and taking back its last change. No tool or argument name reaches the row.
 *
 * The words are the web's own, a generated copy (../mirror, npm run gen:shared); this file only fits them to the
 * phone's row shape. Without a translator (`t` null) each row is its English sentence with the name put in.
 */

import type { TranslateFn } from '@/core/i18n';

import { isOfficeStep, officeStepRow } from '../mirror/officeSteps';
import { say as sayWith } from '../mirror/stepText';

export { isOfficeStep };

/** A sentence through the translator, or its English with the variables put in. */
export function say(t: TranslateFn | null | undefined, key: string, fallback: string, vars: Record<string, string | number> = {}): string {
    return sayWith(t ?? null, key, fallback, vars);
}

/** The title of one of these tools' rows. `step.result` only helps to name a file the call left out. */
export function officeStepTitle(step: { name: string; args: unknown; result: unknown }, { t, running }: { t: TranslateFn | null | undefined; running: boolean }): string {
    return officeStepRow(step.name, step.args, step.result, t ?? null, running).title;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** The file a step was about, lower case, or null: what a later step on the same file is matched by. */
export function stepFileOf(args: unknown): string | null {
    const a = isPlainObject(args) ? args : {};
    const named = isPlainObject(a.file) ? str(a.file.name) : str(a.file);
    const file = named || str(a.name) || str(a.saveAs);
    return file ? file.toLowerCase() : null;
}

/**
 * Indexes of failed rows that a later row answered well: of the same tool, or about the same file (the web's
 * stepRecovery.ts). Such a row reads as done "after a second try", and is not counted as failed.
 */
export function recoveredSteps(names: readonly (string | undefined)[], statuses: readonly string[], files: readonly (string | null)[] = []): Set<number> {
    const out: number[] = [];
    const doneTools = new Set<string>();
    const doneFiles = new Set<string>();
    // From the last step back: a failure is recovered when a step after it did the same tool or the same file well.
    for (let i = statuses.length - 1; i >= 0; i -= 1) {
        const name = names[i];
        const file = files[i] ?? null;
        if (statuses[i] === 'failed' && ((name && doneTools.has(name)) || (file && doneFiles.has(file)))) out.push(i);
        if (statuses[i] !== 'done') continue;
        if (name) doneTools.add(name);
        if (file) doneFiles.add(file);
    }
    return new Set(out.reverse());
}
