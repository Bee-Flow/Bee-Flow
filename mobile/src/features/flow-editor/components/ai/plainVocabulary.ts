/**
 * The builder's own words — trigger, binding, ref — in the person's: what the
 * proposal preview reads its fields and steps through. A port of the part of
 * the web's Builder/chat/plainVocabulary.ts the proposal card uses
 * (plainTerm, stepLabelsOf, describeBinding, fieldPathLabel) and of
 * flow/displayHelpers.ts humanizeTemplate, pinned by proposal.lockstep.test.ts.
 *
 * A reference reads "uses Email from "Read the form"", never
 * `steps.read_1.output.email`; the raw value stays out of the card.
 */

import { classifyRef, fieldTailLabel, parseRefTokens, resolveChipLabel } from '@/features/flow-editor/bindings/refTokens';
import { nodeTypeLabel, type Translate } from '@/features/flow-editor/model';
import { humanizeExpression, humanizeFieldKey, humanizeFieldTail } from '@/features/flow-editor/model/displayHelpers';

const PLAIN_TERMS = {
    trigger: { key: 'handover.vocab.trigger', en: 'how it starts' },
    trigger_title: { key: 'handover.vocab.trigger_title', en: 'How it starts' },
    uses_from: { key: 'handover.vocab.uses_from', en: 'uses {field} from {source}' },
    uses_all_from: { key: 'handover.vocab.uses_all_from', en: 'uses what {source} gave' },
    each_item: { key: 'handover.vocab.each_item', en: 'each item' },
    each_named: { key: 'handover.vocab.each_named', en: 'each {item}' },
    a_step: { key: 'handover.vocab.a_step', en: 'an earlier step' },
    formula: { key: 'handover.vocab.formula', en: 'calculated: {text}' },
} as const;

export type PlainTerm = keyof typeof PLAIN_TERMS;

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** One builder term in the person's words; `{x}` placeholders filled from `params`. */
export function plainTerm(term: PlainTerm, t: Translate, params?: Record<string, string | number>): string {
    const { key, en } = PLAIN_TERMS[term];
    return t(key, en, params);
}

/** Step id → the label the canvas shows. */
export type StepLabels = Map<string, string>;

/** The labels of a definition's trigger(s) and steps, by id; a trigger is "How it starts". */
export function stepLabelsOf(def: { trigger?: unknown; triggers?: unknown; steps?: unknown } | null | undefined, t: Translate): StepLabels {
    const out: StepLabels = new Map();
    const triggers = [def?.trigger, ...(Array.isArray(def?.triggers) ? def.triggers : [])];
    for (const node of [...triggers, ...(Array.isArray(def?.steps) ? def.steps : [])]) {
        if (!isPlainObject(node) || !str(node.id)) continue;
        const isTrigger = triggers.includes(node);
        out.set(node.id as string, str(node.label) || (isTrigger ? plainTerm('trigger_title', t) : (nodeTypeLabel(str(node.type) ?? '', t) || plainTerm('a_step', t))));
    }
    return out;
}

/**
 * A template string as a card subtitle shows it: each reference the way its
 * pill names it ("Code ▸ Text"), references back to back separated by " · ".
 */
export function humanizeTemplate(text: string | undefined, stepLabelById: Map<string, string> | null = null): string {
    if (!text || typeof text !== 'string') return '';
    const tokens = parseRefTokens(text, { mode: 'fixed' });
    if (!tokens.some((tok) => tok.type === 'ref')) return text;
    let out = '';
    let prevRef = false;
    tokens.forEach((tok, i) => {
        if (tok.type === 'literal') {
            const between = prevRef && tokens[i + 1]?.type === 'ref' && !tok.text.trim();
            out += between ? ' · ' : tok.text;
            prevRef = false;
            return;
        }
        const { name, suffix } = resolveChipLabel(tok, stepLabelById);
        const tail = suffix ? humanizeFieldTail(suffix) : '';
        out += `${prevRef ? ' · ' : ''}${tail ? `${name} ▸ ${tail}` : name}`;
        prevRef = true;
    });
    return out;
}

function sourceWords(ref: NonNullable<ReturnType<typeof classifyRef>>, labels: StepLabels | null, t: Translate): string {
    if (ref.source === 'trigger') return plainTerm('trigger', t);
    if (ref.source === 'loop') return ref.itemVar ? plainTerm('each_named', t, { item: humanizeFieldKey(ref.itemVar).toLowerCase() }) : plainTerm('each_item', t);
    const label = ref.stepId ? labels?.get(ref.stepId) : null;
    return label ? `"${label}"` : plainTerm('a_step', t);
}

function refWords(path: unknown, labels: StepLabels | null, t: Translate): string {
    const ref = classifyRef(path);
    if (!ref) return str(path) || '—';
    const source = sourceWords(ref, labels, t);
    const field = ref.fieldPath ? fieldTailLabel(ref.fieldPath) : '';
    return field ? plainTerm('uses_from', t, { field, source }) : plainTerm('uses_all_from', t, { source });
}

function valueWords(v: unknown): string {
    if (v === undefined || v === null || v === '') return '—';
    return typeof v === 'string' ? v : JSON.stringify(v);
}

/** Text with `{{…}}` references, each named the way its pill names it. */
function textWords(text: string, labels: StepLabels | null): string {
    return humanizeTemplate(text, labels) || text || '—';
}

/** A field's value in words: a reference by its source, a formula and a template with their references named, a value as itself. */
export function describeBinding(binding: unknown, labels: StepLabels | null, t: Translate): string {
    if (binding === undefined || binding === null) return '—';
    if (typeof binding === 'string') return textWords(binding, labels);
    if (!isPlainObject(binding)) return JSON.stringify(binding);
    switch (binding.kind) {
        case 'ref': return refWords(binding.path, labels, t);
        case 'template': return textWords(String(binding.value ?? ''), labels);
        case 'expr': return plainTerm('formula', t, { text: humanizeExpression(String(binding.value ?? binding.path ?? ''), labels) });
        default: return 'value' in binding ? valueWords(binding.value) : JSON.stringify(binding);
    }
}

/** A changed field's name: `['settings', 'to']` → "To", `['input', 'from', 'emailAddress']` → "From › Email address". */
export function fieldPathLabel(path: readonly string[]): string {
    return path.slice(1).map((seg) => humanizeFieldKey(seg) || seg).join(' › ') || humanizeFieldKey(path[0] ?? '') || '';
}
