/**
 * askForm.mts: the AI asks the person a few things with buttons or a small form (`ask_user`).
 *
 * The model calls `ask_user` with the fields it needs (a choice, a date, a number, some text, a yes or no in
 * words that fit the question). The chat shows them as one card; the person fills it in, or just types in the
 * chat, which is fine too. Their answers go back as an ordinary user message whose text the model reads, with the
 * answers themselves kept on that message (`formAnswers`) so the chat shows the filled-in form instead of the text.
 *
 * Both chats use this module: the direct chat (routes/ai/directChat/) and the agent chat (core/agentRuntime/).
 * The tool is offered only when the client says it can draw the card (`askFormUi: true` on the turn body), and
 * never on a run without a person (a schedule, an automation, a Cowork run): there is nobody to answer.
 *
 * After the call the turn ends: the person has to answer first. The direct chat stops its tool loop, the agent
 * runtime runs one round without tools (the same wrap-up as a held confirmation), so the model can say one short
 * sentence above the card and nothing more.
 */
import { randomBytes } from 'node:crypto';

export const ASK_FORM_TOOL_NAME = 'ask_user';

export const FIELD_TYPES = ['choice', 'multi_choice', 'yes_no', 'text', 'long_text', 'number', 'date', 'time'] as const;
export type FieldType = typeof FIELD_TYPES[number];

export const ASK_FORM_LIMITS = Object.freeze({
    fields: 8, options: 8, title: 120, label: 200, help: 300, option: 120, placeholder: 120, unit: 20,
    submitLabel: 40, answerText: 2000, idLength: 40,
});

export interface AskFormField {
    id: string;
    type: FieldType;
    label: string;
    required: boolean;
    help?: string;
    placeholder?: string;
    /** choice/multi_choice: the answers. text/number/time: suggestions to click, the person may type another. */
    options?: string[];
    /** choice: besides the options, a box for an answer of the person's own. */
    allowOther?: boolean;
    yesLabel?: string;
    noLabel?: string;
    min?: number;
    max?: number;
    step?: number;
    unit?: string;
    /** What the model already filled in; the person can change it. */
    default?: string | number | boolean | string[];
}

export interface AskForm {
    id: string;
    title?: string;
    submitLabel?: string;
    fields: AskFormField[];
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** "9:30", "09.30", "21u" as HH:MM, or undefined. */
function clockTime(raw: unknown): string | undefined {
    if (typeof raw !== 'string' && typeof raw !== 'number') return undefined;
    const m = String(raw).trim().toLowerCase().match(/^(\d{1,2})(?:[:.h](\d{2}))?\s*(?:u|uur|h)?$/);
    if (!m) return undefined;
    const text = `${m[1].padStart(2, '0')}:${m[2] ?? '00'}`;
    return CLOCK_TIME.test(text) ? text : undefined;
}

export function askFormToolDef() {
    return {
        type: 'function',
        function: {
            name: ASK_FORM_TOOL_NAME,
            description: [
                'Ask the user for information with buttons or a small form instead of asking in your text. Use it EVERY',
                'time you need something from the user before you can go on, also for a follow-up with just one or two',
                'questions: a choice between options, a time, a date, an amount or number of people, a yes or no, or a',
                'short text. Do not end your answer with a question in plain text when the user could click the answer.',
                'Ask everything you need in ONE call (at most 8 fields), only what you cannot find out or reasonably',
                'assume yourself, and never for something the user already told you. Make answering a matter of clicks:',
                'give a choice its options, and give a number, time or text field `options` with the likely answers as',
                'suggestions (e.g. 4, 6, 8, 10 people; 17:00, 18:00, 19:00) - the user can still type another. Set',
                '`allowOther` on a choice when the user may want an answer that is not in the list. For a period use two',
                'time (or date) fields, "from" and "until". Write every label, option and yes/no label in the user\'s',
                'language and in their words: a yes_no field gets labels that say what each answer means ("Yes, with my',
                'partner" / "No, just me"), not a bare yes and no where that would be unclear. Fill in `default` when you',
                'can already make a good guess, so the user only has to confirm it. After calling it you stop: write at',
                'most one short sentence, do not repeat the questions in your text, and wait. The user answers in the',
                'form, or in their own words in the chat; both are fine.',
            ].join(' '),
            parameters: {
                type: 'object',
                properties: {
                    title: { type: 'string', description: 'A short heading for the card, e.g. "Your trip". Optional for a single question.' },
                    submitLabel: { type: 'string', description: 'The text on the send button, e.g. "Plan my trip". Optional.' },
                    fields: {
                        type: 'array',
                        description: 'The questions, in the order the user should answer them. A single field with options is shown as quick-reply buttons that send at once.',
                        items: {
                            type: 'object',
                            properties: {
                                id: { type: 'string', description: 'A short key for this field, e.g. "departure".' },
                                type: { type: 'string', enum: [...FIELD_TYPES], description: 'choice: pick one option (buttons). multi_choice: pick any. yes_no: two answers with your own labels. text: one line. long_text: a few lines. number: a number (min/max/unit). date: a calendar date. time: a time of day (HH:MM).' },
                                label: { type: 'string', description: 'The question, short and plain.' },
                                help: { type: 'string', description: 'Optional one-line explanation under the question.' },
                                required: { type: 'boolean', description: 'Whether the user must answer it. Default true.' },
                                options: { type: 'array', items: { type: 'string' }, description: 'For choice and multi_choice: 2 to 8 options, the most likely first. For number, time and text: up to 8 suggested answers to click (numbers as "6", times as "18:00"); the user can still type another.' },
                                allowOther: { type: 'boolean', description: 'For choice: also offer a box for an answer of the user\'s own.' },
                                yesLabel: { type: 'string', description: 'For yes_no: what the yes answer says, e.g. "Yes, send it".' },
                                noLabel: { type: 'string', description: 'For yes_no: what the no answer says, e.g. "No, keep it as a draft".' },
                                placeholder: { type: 'string', description: 'For text, long_text and number: an example answer.' },
                                min: { type: 'number', description: 'For number: the lowest value.' },
                                max: { type: 'number', description: 'For number: the highest value.' },
                                step: { type: 'number', description: 'For number: the step, e.g. 1 for whole numbers or 0.01 for money.' },
                                unit: { type: 'string', description: 'For number: the unit shown next to it, e.g. "EUR", "km", "people".' },
                                default: { description: 'Your best guess, already filled in: an option text, a list of options (multi_choice), true/false (yes_no), a number, text, a date as YYYY-MM-DD or a time as HH:MM.' },
                            },
                            required: ['id', 'type', 'label'],
                        },
                    },
                },
                required: ['fields'],
            },
        },
    };
}

/** Offer `ask_user` once, when the client can draw the card. */
export function addAskFormTool(tools: Array<{ function?: { name?: unknown } }>, enabled: boolean): void {
    if (!enabled) return;
    if (tools.some((t) => t.function?.name === ASK_FORM_TOOL_NAME)) return;
    tools.push(askFormToolDef());
}

function clip(value: unknown, max: number): string | undefined {
    if (typeof value !== 'string') return undefined;
    const t = value.replace(/\s+/g, ' ').trim();
    return t ? t.slice(0, max) : undefined;
}

function finite(value: unknown): number | undefined {
    const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
}

function fieldId(raw: unknown, index: number, taken: Set<string>): string {
    const base = (typeof raw === 'string' ? raw : '').toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, ASK_FORM_LIMITS.idLength) || `field_${index + 1}`;
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
    taken.add(id);
    return id;
}

function cleanOptions(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const o of raw) {
        const text = clip(typeof o === 'number' ? String(o) : o, ASK_FORM_LIMITS.option);
        if (!text || seen.has(text.toLowerCase())) continue;
        seen.add(text.toLowerCase());
        out.push(text);
        if (out.length >= ASK_FORM_LIMITS.options) break;
    }
    return out;
}

function asBoolean(value: unknown): boolean | undefined {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') {
        const v = value.trim().toLowerCase();
        if (['true', 'yes', 'ja', 'y'].includes(v)) return true;
        if (['false', 'no', 'nee', 'n'].includes(v)) return false;
    }
    return undefined;
}

function choiceDefault(field: AskFormField, raw: unknown): string | undefined {
    const text = clip(raw, ASK_FORM_LIMITS.option);
    return text && (field.options?.includes(text) || field.allowOther) ? text : undefined;
}

function multiDefault(field: AskFormField, raw: unknown): string[] | undefined {
    const list = (Array.isArray(raw) ? raw : [raw]).map((o) => clip(o, ASK_FORM_LIMITS.option)).filter((o): o is string => !!o && !!field.options?.includes(o));
    return list.length ? [...new Set(list)] : undefined;
}

function numberDefault(field: AskFormField, raw: unknown): number | undefined {
    const n = finite(raw);
    if (n === undefined) return undefined;
    if (field.min !== undefined && n < field.min) return undefined;
    if (field.max !== undefined && n > field.max) return undefined;
    return n;
}

function dateDefault(raw: unknown): string | undefined {
    const text = typeof raw === 'string' ? raw.trim().slice(0, 10) : '';
    return ISO_DATE.test(text) && !Number.isNaN(Date.parse(text)) ? text : undefined;
}

const DEFAULT_OF: Partial<Record<FieldType, (field: AskFormField, raw: unknown) => AskFormField['default']>> = {
    choice: choiceDefault,
    multi_choice: multiDefault,
    yes_no: (_f, raw) => asBoolean(raw),
    number: numberDefault,
    date: (_f, raw) => dateDefault(raw),
    time: (_f, raw) => clockTime(raw),
    long_text: (_f, raw) => clip(raw, ASK_FORM_LIMITS.answerText),
};

/** The model's guess, kept only when it fits the field. */
function cleanDefault(field: AskFormField, raw: unknown): AskFormField['default'] {
    if (raw === undefined || raw === null) return undefined;
    const of = DEFAULT_OF[field.type];
    return of ? of(field, raw) : clip(raw, ASK_FORM_LIMITS.answerText / 4);
}

/** Suggestions to click on a number, time or text field: only those that fit the field. */
function suggestionsFor(field: AskFormField, raw: unknown): string[] {
    if (field.type === 'text') return cleanOptions(raw);
    if (field.type === 'time') return [...new Set(cleanOptions(raw).map(clockTime).filter((t): t is string => !!t))];
    if (field.type !== 'number') return [];
    const fits = (n: number) => (field.min === undefined || n >= field.min) && (field.max === undefined || n <= field.max);
    return [...new Set(cleanOptions(raw).map(finite).filter((n): n is number => n !== undefined && fits(n)).map(String))];
}

function yesNoExtras(field: AskFormField, f: Record<string, unknown>): void {
    const yes = clip(f.yesLabel, ASK_FORM_LIMITS.option);
    const no = clip(f.noLabel, ASK_FORM_LIMITS.option);
    if (yes) field.yesLabel = yes;
    if (no) field.noLabel = no;
}

function numberExtras(field: AskFormField, f: Record<string, unknown>): void {
    const min = finite(f.min);
    const max = finite(f.max);
    const step = finite(f.step);
    if (min !== undefined) field.min = min;
    if (max !== undefined && (min === undefined || max >= min)) field.max = max;
    if (step !== undefined && step > 0) field.step = step;
    const unit = clip(f.unit, ASK_FORM_LIMITS.unit);
    if (unit) field.unit = unit;
}

/** The type's own settings on `field`; null when a choice has nothing to choose from. */
function withTypeExtras(field: AskFormField, f: Record<string, unknown>): AskFormField | null {
    if (field.type === 'choice' || field.type === 'multi_choice') {
        const options = cleanOptions(f.options);
        if (options.length < 1) return null;
        field.options = options;
        if (field.type === 'choice' && f.allowOther === true) field.allowOther = true;
    }
    if (field.type === 'yes_no') yesNoExtras(field, f);
    if (field.type === 'number') numberExtras(field, f);
    if (field.type === 'text' || field.type === 'long_text' || field.type === 'number') {
        const placeholder = clip(f.placeholder, ASK_FORM_LIMITS.placeholder);
        if (placeholder) field.placeholder = placeholder;
    }
    const suggestions = suggestionsFor(field, f.options);
    if (suggestions.length) field.options = suggestions;
    return field;
}

function cleanField(raw: unknown, index: number, taken: Set<string>): AskFormField | null {
    if (!raw || typeof raw !== 'object') return null;
    const f = raw as Record<string, unknown>;
    const type = typeof f.type === 'string' ? f.type.trim().toLowerCase().replace(/[\s-]/g, '_') : '';
    const label = clip(f.label ?? f.question, ASK_FORM_LIMITS.label);
    if (!label || !(FIELD_TYPES as readonly string[]).includes(type)) return null;
    const field: AskFormField = { id: fieldId(f.id, index, taken), type: type as FieldType, label, required: f.required !== false };
    const help = clip(f.help, ASK_FORM_LIMITS.help);
    if (help) field.help = help;
    if (!withTypeExtras(field, f)) return null;
    const guess = cleanDefault(field, f.default);
    if (guess !== undefined) field.default = guess;
    return field;
}

/** The model's arguments as the card the client draws, or what to tell the model when nothing usable is left. */
export function normalizeAskForm(args: unknown, makeId: () => string = () => `f_${randomBytes(6).toString('hex')}`): { form: AskForm } | { error: string } {
    const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
    const rawFields = Array.isArray(a.fields) ? a.fields : [];
    const taken = new Set<string>();
    const fields: AskFormField[] = [];
    for (const raw of rawFields) {
        const field = cleanField(raw, fields.length, taken);
        if (field) fields.push(field);
        if (fields.length >= ASK_FORM_LIMITS.fields) break;
    }
    if (fields.length === 0) {
        return { error: `Give ${ASK_FORM_TOOL_NAME} at least one field with an id, a type (${FIELD_TYPES.join(', ')}) and a label; a choice field needs options.` };
    }
    const form: AskForm = { id: makeId(), fields };
    const title = clip(a.title, ASK_FORM_LIMITS.title);
    if (title) form.title = title;
    const submitLabel = clip(a.submitLabel, ASK_FORM_LIMITS.submitLabel);
    if (submitLabel) form.submitLabel = submitLabel;
    return { form };
}

/** What the model reads back: that the card is up and that it should wait. The form itself rides along for the UI only. */
export const ASK_FORM_SHOWN_NOTE = 'The form is shown to the user. Stop here: write at most one short sentence (or nothing), do not repeat the questions, and wait for their answer.';

/** The executor the tool dispatcher runs (core/tools/builtinToolFamilies.js). Never throws. */
export function executeAskForm(_toolName: string, args: unknown) {
    const out = normalizeAskForm(args);
    if ('error' in out) return { error: out.error };
    return { _action: 'ask_form', shown: true, note: ASK_FORM_SHOWN_NOTE, _askForm: out.form };
}

/** The form a tool result carries, when it is an `ask_user` result. */
export function askFormOf(result: unknown): AskForm | null {
    if (!result || typeof result !== 'object') return null;
    const r = result as { _action?: unknown; _askForm?: unknown };
    return r._action === 'ask_form' && r._askForm && typeof r._askForm === 'object' ? r._askForm as AskForm : null;
}

/** The model's copy of an `ask_user` result: never the form (its texts may hold values the shield restored). */
export function askFormModelCopy(result: unknown): unknown {
    if (!askFormOf(result)) return result;
    return { shown: true, note: ASK_FORM_SHOWN_NOTE };
}

/** Shown and stored as the answer when the model wrote nothing around its form, so the turn is never an empty bubble. */
export function askFormFallbackText(form: AskForm): string {
    return form.title || form.fields[0]?.label || '';
}

/**
 * The system line for the round after the call (agent runtime): no tools are offered, the model only says one
 * short sentence.
 */
export const ASK_FORM_WRAP_UP_NUDGE = 'You have shown the user a form (ask_user) and are waiting for their answer. Write at most one short sentence that invites them to fill it in, in their language, without repeating the questions. Do not answer the questions yourself.';

// ── The answers, on the user's message ──────────────────────────────────────

export interface FormAnswer {
    id: string;
    label: string;
    type: FieldType;
    /** What the chat shows, in the person's words ("Yes, with my partner", "20 December 2026", "2 people"). */
    display: string;
    skipped?: boolean;
}

export interface FormAnswers {
    formId: string;
    title?: string;
    answers: FormAnswer[];
}

function cleanAnswer(a: unknown, index: number): FormAnswer | null {
    if (!a || typeof a !== 'object') return null;
    const x = a as Record<string, unknown>;
    const label = clip(x.label, ASK_FORM_LIMITS.label);
    if (!label) return null;
    const type = typeof x.type === 'string' && (FIELD_TYPES as readonly string[]).includes(x.type) ? x.type as FieldType : 'text';
    const display = typeof x.display === 'string' ? x.display.trim().slice(0, ASK_FORM_LIMITS.answerText) : '';
    const id = typeof x.id === 'string' && x.id.trim() ? x.id.trim().slice(0, ASK_FORM_LIMITS.idLength) : `field_${index + 1}`;
    return { id, label, type, display, ...(x.skipped === true || !display ? { skipped: true } : {}) };
}

/**
 * The answers a client sends with the user message (`formAnswers` on the turn body), bounded and shaped for the
 * stored row. Only display text is kept: the model reads the message text, the chat draws these. Null when
 * there is nothing usable.
 */
export function sanitizeFormAnswers(raw: unknown): FormAnswers | null {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Record<string, unknown>;
    const formId = typeof r.formId === 'string' ? r.formId.trim().slice(0, ASK_FORM_LIMITS.idLength) : '';
    if (!formId || !Array.isArray(r.answers)) return null;
    const answers: FormAnswer[] = [];
    for (const a of r.answers.slice(0, ASK_FORM_LIMITS.fields)) {
        const answer = cleanAnswer(a, answers.length);
        if (answer) answers.push(answer);
    }
    if (answers.length === 0) return null;
    const title = clip(r.title, ASK_FORM_LIMITS.title);
    return { formId, ...(title ? { title } : {}), answers };
}
