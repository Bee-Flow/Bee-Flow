/**
 * The ask_user card's model, pure (server: core/conversation/askForm.mts).
 *
 * The AI asks a few things with buttons or a small form; the person fills it in or just types in the chat. What is
 * sent back is an ordinary message: its TEXT is what the AI reads, its `formAnswers` are what the chat draws (the
 * filled-in form, never that text).
 *
 *   initialValues(form)            what the card starts with (the AI's own guesses filled in)
 *   problemsOf(form, values)       per field, why it cannot be sent yet
 *   pickSends(form)                one question with buttons: a click sends at once
 *   hasSendButton(form)            whether anything is left to send by hand
 *   buildReply(form, values, …)    the message text and the answers for the chat
 *   formStateOf(msg, all)          pending, answered (with the answers) or skipped
 */

type FieldType = 'choice' | 'multi_choice' | 'yes_no' | 'text' | 'long_text' | 'number' | 'date' | 'time';

export interface AskFormField {
    id: string;
    type: FieldType;
    label: string;
    required?: boolean;
    help?: string;
    placeholder?: string;
    /** choice/multi_choice: the answers. text/number/time: suggestions to click; the person may type another. */
    options?: string[];
    /** choice: a box for an answer of the person's own next to the options. */
    allowOther?: boolean;
    yesLabel?: string;
    noLabel?: string;
    min?: number;
    max?: number;
    step?: number;
    unit?: string;
    default?: string | number | boolean | string[];
}

export interface AskForm {
    id: string;
    title?: string;
    submitLabel?: string;
    fields: AskFormField[];
}

interface FormAnswer {
    id: string;
    label: string;
    type: FieldType;
    display: string;
    skipped?: boolean;
}

export interface FormAnswers {
    formId: string;
    title?: string;
    answers: FormAnswer[];
}

/** A field's value in the card: an option, options, yes (true) or no (false), text, or nothing yet. */
export type FieldValue = string | string[] | boolean | null;
export type FormValues = Record<string, FieldValue>;

export type FieldProblem = 'required' | 'not_a_number' | 'too_low' | 'too_high' | 'not_a_date' | 'not_a_time';

type Translate = (key: string, fallback: string, params?: Record<string, unknown>) => string;

const TYPES: readonly FieldType[] = ['choice', 'multi_choice', 'yes_no', 'text', 'long_text', 'number', 'date', 'time'];
const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** A form as it came from the server (an SSE event, a stored message), or null when it is not one. */
export function readAskForm(raw: unknown): AskForm | null {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as { id?: unknown; title?: unknown; submitLabel?: unknown; fields?: unknown };
    if (typeof r.id !== 'string' || !Array.isArray(r.fields)) return null;
    const fields = r.fields.filter((f): f is AskFormField => !!f && typeof f === 'object'
        && typeof (f as AskFormField).id === 'string' && typeof (f as AskFormField).label === 'string'
        && TYPES.includes((f as AskFormField).type));
    if (fields.length === 0) return null;
    return {
        id: r.id,
        ...(typeof r.title === 'string' && r.title ? { title: r.title } : {}),
        ...(typeof r.submitLabel === 'string' && r.submitLabel ? { submitLabel: r.submitLabel } : {}),
        fields,
    };
}

/** Stored answers as the chat draws them, or null. */
export function readFormAnswers(raw: unknown): FormAnswers | null {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as { formId?: unknown; title?: unknown; answers?: unknown };
    if (typeof r.formId !== 'string' || !Array.isArray(r.answers)) return null;
    const answers = r.answers.filter((a): a is FormAnswer => !!a && typeof a === 'object' && typeof (a as FormAnswer).label === 'string');
    if (answers.length === 0) return null;
    return { formId: r.formId, ...(typeof r.title === 'string' && r.title ? { title: r.title } : {}), answers };
}

const isRequired = (f: AskFormField) => f.required !== false;

export function initialValues(form: AskForm): FormValues {
    const values: FormValues = {};
    for (const f of form.fields) {
        const d = f.default;
        if (f.type === 'multi_choice') values[f.id] = Array.isArray(d) ? d.filter(o => f.options?.includes(o)) : [];
        else if (f.type === 'yes_no') values[f.id] = typeof d === 'boolean' ? d : null;
        else if (f.type === 'number') values[f.id] = typeof d === 'number' ? String(d) : '';
        else if (f.type === 'choice') values[f.id] = typeof d === 'string' && (f.options?.includes(d) || f.allowOther) ? d : null;
        else values[f.id] = typeof d === 'string' ? d : '';
    }
    return values;
}

function isEmpty(value: FieldValue | undefined): boolean {
    if (value === null || value === undefined) return true;
    if (Array.isArray(value)) return value.length === 0;
    return typeof value === 'string' && value.trim() === '';
}

/**
 * A number as people type it: "1.5", "1,5", "1 000", "1.250,50", "1,250.50", "1.000.000". With both marks the last
 * one is the decimal point; one mark alone is a decimal point, unless it repeats (then it groups thousands).
 * Null when it is not a number.
 */
export function parseNumber(text: string): number | null {
    let t = text.trim().replace(/[\s ']/g, '');
    if (!t) return null;
    const dot = t.lastIndexOf('.');
    const comma = t.lastIndexOf(',');
    if (dot >= 0 && comma >= 0) {
        t = comma > dot ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
    } else if (comma >= 0) {
        t = t.split(',').length > 2 ? t.replace(/,/g, '') : t.replace(',', '.');
    } else if (dot >= 0 && t.split('.').length > 2) {
        t = t.replace(/\./g, '');
    }
    if (!/^-?(\d+\.?\d*|\.\d+)$/.test(t)) return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
}

function numberProblem(f: AskFormField, text: string): FieldProblem | null {
    const n = parseNumber(text);
    if (n === null) return 'not_a_number';
    if (f.min !== undefined && n < f.min) return 'too_low';
    if (f.max !== undefined && n > f.max) return 'too_high';
    return null;
}

/** Why each field cannot be sent yet; an empty object when the form is ready. */
export function problemsOf(form: AskForm, values: FormValues): Record<string, FieldProblem> {
    const out: Record<string, FieldProblem> = {};
    for (const f of form.fields) {
        const v = values[f.id];
        if (isEmpty(v)) {
            if (isRequired(f)) out[f.id] = 'required';
            continue;
        }
        if (f.type === 'number') {
            const p = numberProblem(f, String(v));
            if (p) out[f.id] = p;
        }
        if (f.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(String(v))) out[f.id] = 'not_a_date';
        if (f.type === 'time' && !CLOCK_TIME.test(String(v))) out[f.id] = 'not_a_time';
    }
    return out;
}

/** The buttons a field offers to click: its options, the two answers of a yes/no, or suggestions. */
function hasButtons(f: AskFormField): boolean {
    return f.type === 'yes_no' || (f.options?.length ?? 0) > 0;
}

/** One question with buttons: a click on one sends the answer at once. */
export function pickSends(form: AskForm): boolean {
    return form.fields.length === 1 && hasButtons(form.fields[0]);
}

/** Whether the card needs a Send button: not for one question whose only answers are its buttons. */
export function hasSendButton(form: AskForm): boolean {
    if (form.fields.length !== 1) return true;
    const f = form.fields[0];
    return !(f.type === 'yes_no' || (f.type === 'choice' && !f.allowOther));
}

function dateDisplay(iso: string, locale: string): string {
    const [y, m, d] = iso.split('-').map(Number);
    const date = new Date(y, (m || 1) - 1, d || 1);
    if (Number.isNaN(date.getTime())) return iso;
    const tag = !locale || locale === 'en' ? 'en-GB' : locale;
    try {
        return new Intl.DateTimeFormat(tag, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(date);
    } catch {
        return iso;
    }
}

function numberDisplay(n: number, unit: string | undefined, locale: string): string {
    const tag = !locale || locale === 'en' ? 'en-GB' : locale;
    let text: string;
    try { text = new Intl.NumberFormat(tag, { maximumFractionDigits: 6 }).format(n); } catch { text = String(n); }
    return unit ? `${text} ${unit}` : text;
}

export function yesNoLabels(f: AskFormField, t: Translate): { yes: string; no: string } {
    return { yes: f.yesLabel || t('chat_ask_form.yes', 'Yes'), no: f.noLabel || t('chat_ask_form.no', 'No') };
}

/** How the chat shows one value, in the person's words. '' for nothing. */
export function displayOf(f: AskFormField, value: FieldValue | undefined, locale: string, t: Translate): string {
    if (isEmpty(value)) return '';
    if (f.type === 'yes_no') return value === true ? yesNoLabels(f, t).yes : yesNoLabels(f, t).no;
    if (f.type === 'multi_choice') return (value as string[]).join(', ');
    if (f.type === 'date') return dateDisplay(String(value), locale);
    if (f.type === 'time') return String(value);
    if (f.type === 'number') {
        const n = parseNumber(String(value));
        return n === null ? String(value) : numberDisplay(n, f.unit, locale);
    }
    return String(value).trim();
}

/** What the AI reads for one value: the display, and the date in ISO next to it so nothing is ambiguous. */
function modelValueOf(f: AskFormField, value: FieldValue | undefined, display: string): string {
    if (f.type === 'date' && typeof value === 'string' && value) return `${display} (${value})`;
    if (f.type === 'number' && typeof value === 'string') {
        const n = parseNumber(value);
        if (n !== null) return f.unit ? `${n} ${f.unit}` : String(n);
    }
    return display;
}

export interface Reply {
    /** What the AI reads, as the user's message. */
    text: string;
    /** What the chat draws in the user's place (stored on the message). */
    formAnswers: FormAnswers;
}

export function buildReply(form: AskForm, values: FormValues, locale: string, t: Translate): Reply {
    const answers: FormAnswer[] = form.fields.map((f) => {
        const display = displayOf(f, values[f.id], locale, t);
        return { id: f.id, label: f.label, type: f.type, display, ...(display ? {} : { skipped: true }) };
    });
    const formAnswers: FormAnswers = { formId: form.id, ...(form.title ? { title: form.title } : {}), answers };
    const notAnswered = t('chat_ask_form.model_not_answered', '(not answered)');
    // One question: the answer alone is the message, as if the person had typed it. An optional one left empty
    // says so: an empty message would never be sent.
    if (form.fields.length === 1) {
        const f = form.fields[0];
        return { text: answers[0].display ? modelValueOf(f, values[f.id], answers[0].display) : `${f.label}: ${notAnswered}`, formAnswers };
    }
    const lines = form.fields.map((f, i) => {
        const a = answers[i];
        return `- ${f.label}: ${a.display ? modelValueOf(f, values[f.id], a.display) : notAnswered}`;
    });
    const heading = form.title
        ? t('chat_ask_form.model_heading_titled', 'My answers to "{title}":', { title: form.title })
        : t('chat_ask_form.model_heading', 'My answers:');
    return { text: `${heading}\n${lines.join('\n')}`, formAnswers };
}

export type FormState = { kind: 'pending' } | { kind: 'answered'; answers: FormAnswers } | { kind: 'skipped' };

/**
 * Where the card of `msg` stands: answered when the next message of the person carries its answers, skipped when
 * the person wrote something else instead, else still open.
 */
export function formStateOf(msg: { id?: string; askForm?: unknown }, all: Array<{ id?: string; role?: string; content?: unknown; formAnswers?: unknown }>): FormState {
    const form = readAskForm(msg.askForm);
    const at = all.findIndex(m => m === msg || (!!msg.id && m.id === msg.id));
    if (!form || at < 0) return { kind: 'pending' };
    const next = all.slice(at + 1).find(m => m.role === 'user');
    if (!next) return { kind: 'pending' };
    const answers = readFormAnswers(next.formAnswers);
    return answers && answers.formId === form.id ? { kind: 'answered', answers } : { kind: 'skipped' };
}
