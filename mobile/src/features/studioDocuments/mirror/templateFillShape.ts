/**
 * The shapes of a template fill-in form, read defensively from the routes'
 * answers: the fields of the contract (`FillField`), and what is shown next to
 * the values of a document that is being filled in together (`FillTeam`: who
 * filled in which field, requests to colleagues, the notes people leave each
 * other and the assistant's final check, server/core/documents/fillTogether.mts).
 *
 * No imports and no requests: templateFillApi.ts and templateFillTeamApi.ts
 * call the routes and read their answers with these.
 */

export interface FillField {
    key: string;
    type: string;
    label: string;
    required: boolean;
    /** One short line for under the label (the contract's summary). */
    help?: string;
    /** The full instructions, shown on request. */
    details?: string;
    example?: unknown;
    /** The contract's default: offered as a suggestion, never counted as filled in. */
    suggestion?: unknown;
    options?: string[];
    fields?: FillField[];
    /** Worked out by the document itself (a total): the form shows it, nobody types it. */
    calculate?: { op: 'sum'; list: string; field: string };
}

export interface ValueRequest {
    id: string;
    fields: string[];
    assigneeId: string;
    requestedBy: string;
    message: string;
    createdAt: string;
    doneAt?: string;
    cancelledAt?: string;
}

export type FilledBy = Record<string, { userId: string; at: string; via?: 'ai' }>;

export interface FieldNote {
    id: string;
    /** The field the note is at; '' for a note on the whole document. */
    key: string;
    userId: string;
    text: string;
    at: string;
}

export interface FillFinding {
    key: string;
    /** rewrite: a better wording is offered. doubt: the value does not look right. */
    kind: 'rewrite' | 'doubt';
    reason: string;
    suggestion?: string;
}

export interface FillReview {
    at: string;
    checked: number;
    findings: FillFinding[];
}

/** What is shown next to the values of a document that is being filled in. */
export interface FillTeam {
    requests: ValueRequest[];
    filledBy: FilledBy;
    notes: FieldNote[];
    /** Null while the document was never checked. */
    review: FillReview | null;
}

export const NO_TEAM: FillTeam = { requests: [], filledBy: {}, notes: [], review: null };

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const HELP_MAX = 140;

/** The first sentence of a long instruction, cut at a word when it runs on. */
function firstSentence(textValue: string): string {
    const flat = textValue.split('\n').join(' ').trim();
    const stop = flat.indexOf('. ');
    const sentence = stop > 0 ? flat.slice(0, stop + 1) : flat;
    if (sentence.length <= HELP_MAX) return sentence;
    const cut = sentence.slice(0, HELP_MAX);
    const space = cut.lastIndexOf(' ');
    return `${cut.slice(0, space > 40 ? space : HELP_MAX).trimEnd()}…`;
}

/** The short line under the label, the full instructions behind it, and the default to offer. */
function guidanceOf(raw: Record<string, unknown>): Pick<FillField, 'help' | 'details' | 'suggestion'> {
    const instructions = text(raw.instructions) || text(raw.help);
    const help = text(raw.summary) || firstSentence(instructions);
    const details = instructions && instructions !== help ? instructions : '';
    const hasDefault = raw.default !== undefined && raw.default !== null && raw.default !== '';
    return {
        ...(help ? { help } : {}),
        ...(details ? { details } : {}),
        ...(hasDefault ? { suggestion: raw.default } : {}),
    };
}

/** A calculation the form knows how to show: the sum of one column of a list. */
function calculationOf(raw: unknown): Pick<FillField, 'calculate'> {
    if (!isObject(raw) || raw.op !== 'sum' || typeof raw.list !== 'string' || typeof raw.field !== 'string') return {};
    return { calculate: { op: 'sum', list: raw.list, field: raw.field } };
}

/** One parameter of the contract as the form shows it, or null when it has no key. */
export function fieldOf(raw: unknown): FillField | null {
    if (!isObject(raw) || typeof raw.key !== 'string' || !raw.key) return null;
    return {
        key: raw.key,
        type: text(raw.type) || 'text',
        label: text(raw.label) || raw.key,
        required: raw.required === true,
        ...guidanceOf(raw),
        ...(raw.example !== undefined ? { example: raw.example } : {}),
        ...(Array.isArray(raw.options) ? { options: raw.options.filter((o): o is string => typeof o === 'string') } : {}),
        ...(Array.isArray(raw.fields) ? { fields: raw.fields.map(fieldOf).filter((f): f is FillField => !!f) } : {}),
        ...calculationOf(raw.calculate),
    };
}

function requestsFrom(raw: unknown): ValueRequest[] {
    return list(raw).filter((r): r is ValueRequest => isObject(r) && typeof r.id === 'string' && typeof r.assigneeId === 'string' && Array.isArray(r.fields));
}

function notesFrom(raw: unknown): FieldNote[] {
    return list(raw).filter((n): n is FieldNote => isObject(n) && typeof n.id === 'string' && typeof n.key === 'string'
        && typeof n.userId === 'string' && typeof n.text === 'string');
}

const isFinding = (f: unknown): f is FillFinding & { was?: string } => isObject(f) && typeof f.key === 'string'
    && (f.kind === 'rewrite' || f.kind === 'doubt') && typeof f.reason === 'string';

/**
 * The final check, read defensively. The routes answer only the remarks that
 * still apply; the document's own settings also keep the value each remark was
 * made about (`was`), so with `values` a remark on a value that changed since
 * is left out here as well.
 */
function reviewFrom(raw: unknown, values?: Record<string, unknown>): FillReview | null {
    if (!isObject(raw) || typeof raw.at !== 'string') return null;
    const findings = list(raw.findings).filter(isFinding)
        .filter((f) => !values || typeof f.was !== 'string' || f.was === JSON.stringify(values[f.key] ?? null))
        .map((f) => ({ key: f.key, kind: f.kind, reason: f.reason, ...(typeof f.suggestion === 'string' ? { suggestion: f.suggestion } : {}) }));
    return { at: raw.at, checked: typeof raw.checked === 'number' ? raw.checked : 0, findings };
}

/** The four, from a route's answer (or from a document's settings, with its `values`). */
export function teamOf(body: unknown, values?: Record<string, unknown>): FillTeam {
    const b = isObject(body) ? body : {};
    return {
        requests: requestsFrom(b.requests), filledBy: isObject(b.filledBy) ? b.filledBy as FilledBy : {},
        notes: notesFrom(b.notes), review: reviewFrom(b.review, values),
    };
}

export const isOpenRequest = (r: ValueRequest): boolean => !r.doneAt && !r.cancelledAt;
