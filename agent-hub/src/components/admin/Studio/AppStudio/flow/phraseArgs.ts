import type { TranslateFn } from '@/hooks/useTranslation';
import type { AppDefinition } from '../inspector/appDefinition';
import type { ActionStep } from './stepCatalog';

/**
 * What a step phrase (flow/stepPhrases.ts) is made of. A leaf module on purpose: the step files
 * under steps/ import their helpers from here, and stepKinds.ts (which loads those files) imports
 * the types, so none of them may import stepPhrases.ts or stepKinds.ts for a value.
 */

/** The prefix of every phrase key; a phrase is `${PHRASE_PREFIX}${suffix}`. */
export const PHRASE_PREFIX = 'studio_apps_effects.phrase_';

export type PhraseParams = Record<string, string | number>;

/** The wording a pick chose: a key of the kind's `texts` and the values for its placeholders. */
export type PhrasePick = [suffix: string, params?: PhraseParams];

/** What a pick may look up. Callers without the lists pass nothing and get the generic wording. */
export interface PhraseContext {
    t: TranslateFn;
    definition?: AppDefinition | null;
    titleFor?: ((automationId?: string | null) => string | null) | null;
    tableName?: ((tableId?: string | null) => string | null) | null;
}

/**
 * The phrase of one step kind: a verb phrase that completes "When clicked, it …". `texts` is every
 * wording the kind can come out as (suffix → English); `pick` chooses one from the step's own
 * fields, or returns null for the kind's label. A kind with one wording needs no pick.
 */
export interface StepPhrase {
    texts: Record<string, string>;
    pick?: (step: ActionStep, ctx: PhraseContext) => PhrasePick | null;
}

/** A longer text is cut here, as describeAction cuts the text of a message. */
export const PHRASE_TEXT_MAX = 24;

/**
 * The plain text a field holds, ready to quote: '' when it is empty, not text, or built from a
 * formula or a placeholder ("Hi {{form.name}}"), because an expression is no wording for a sentence.
 */
export function plainText(value: unknown, max: number = PHRASE_TEXT_MAX): string {
    let raw: unknown = value;
    if (raw && typeof raw === 'object') {
        const binding = raw as { kind?: unknown; value?: unknown };
        raw = binding.kind === 'static' ? binding.value : '';
    }
    if (typeof raw === 'number' && Number.isFinite(raw)) raw = String(raw);
    if (typeof raw !== 'string' || raw.includes('{') || raw.includes('}')) return '';
    const text = raw.replace(/\s+/g, ' ').trim();
    return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
}

/** A pick for a kind whose wording only changes with one optional text: the named wording when there is text. */
export function withText(plain: string, named: string, param: string, text: string): PhrasePick {
    return text ? [named, { [param]: text }] : [plain];
}

/** The name of the screen with this id, '' when the id is missing or unknown. */
export function screenNameOf(ctx: PhraseContext, screenId: unknown): string {
    if (typeof screenId !== 'string') return '';
    const screen = (ctx.definition?.screens || []).find((s) => s.id === screenId);
    return plainText(screen?.name, 40);
}

/** The name of the table with this id, '' when the caller cannot name it. */
export function tableNameOf(ctx: PhraseContext, tableId: unknown): string {
    if (typeof tableId !== 'string' || !tableId || typeof ctx.tableName !== 'function') return '';
    return plainText(ctx.tableName(tableId), 40);
}
