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
export { recoveredSteps } from '../mirror/stepRecovery';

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
    const file = named || str(a.name);
    return file ? file.toLowerCase() : null;
}
