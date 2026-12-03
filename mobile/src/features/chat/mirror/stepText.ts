// GENERATED from agent-hub/src/components/chat/MessageItem/stepText.ts by scripts/gen-shared-mirror.mjs — do not edit
// Small helpers the step rows share: say a sentence with its {variables} filled in, with or without a translator,
// and read the plain values a tool call carries.
import type { TranslateFn } from '@/core/i18n';

export const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
export const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** A sentence through the translator (or, without one, its English with the variables put in). */
export function say(t: TranslateFn | null, key: string, fallback: string, vars: Record<string, string | number> = {}): string {
    if (t) return t(key, fallback, vars);
    return Object.entries(vars).reduce((text, [k, v]) => text.split(`{${k}}`).join(String(v)), fallback);
}

/** The done and the going-on sentence of one kind of step: [doneKey, doneFallback, doingKey, doingFallback]. */
export type StepWords = readonly [done: string, doneFallback: string, doing: string, doingFallback: string];

export interface StepRow { title: string; detail: string }

/** One step's row from its words, said as going on while it runs. */
export function stepRow(words: StepWords, t: TranslateFn | null, running: boolean, vars: Record<string, string | number>): StepRow {
    const [key, fallback] = running ? [words[2], words[3]] : [words[0], words[1]];
    return { title: say(t, key, fallback, vars), detail: '' };
}
