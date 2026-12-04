/**
 * Contract readers for the fill-in form of a document made from a template
 * (server/routes/studioDocuments/templateValues.mts and valueRequests.mts):
 * the document with its fields (GET /api/studio-documents/:id, the contract
 * and what settings keep for the form), and where the filling stands, as every
 * route of the form answers it (`fillAnswer`). Read defensively, the web's way
 * (agent-hub api/templateFillApi.ts, templateFillTeamApi.ts).
 */

export interface FillField {
    key: string;
    type: string;
    label: string;
    required: boolean;
    /** One short line for under the label. */
    help?: string;
    /** The full instructions, shown on request. */
    details?: string;
    example?: unknown;
    /** The contract's default: offered, never counted as filled in. */
    suggestion?: unknown;
    options?: string[];
    fields?: FillField[];
    /** Worked out by the document itself (a total): shown, never typed. */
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
    /** '' for a note on the whole document. */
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

/** What is shown next to the values: requests to colleagues, who filled in what, notes, the final check. */
export interface FillTeam {
    requests: ValueRequest[];
    filledBy: FilledBy;
    notes: FieldNote[];
    review: FillReview | null;
}

export const NO_TEAM: FillTeam = { requests: [], filledBy: {}, notes: [], review: null };

export interface FillDocument {
    id: string;
    name: string;
    /** A presentation downloads as PowerPoint and has no filled-in preview page. */
    format: 'pdf' | 'pptx';
    editable: boolean;
    fields: FillField[];
    values: Record<string, unknown>;
    finished: boolean;
    /** Filed in a project: people fill it in together there. */
    projectId: string | null;
    team: FillTeam;
    versionId: string | null;
}

export interface FillProgress {
    values: Record<string, unknown>;
    missingRequired: { key: string; label: string }[];
    issues: string[];
    rejected: { key: string; message: string }[];
    complete: boolean;
    filled: number;
    total: number;
    finished: boolean;
    team: FillTeam;
    versionId: string | null;
}

type Loose = Record<string, unknown>;
const isObject = (v: unknown): v is Loose => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const HELP_MAX = 140;

/** The first sentence of a long instruction, cut at a word when it runs on. */
function firstSentence(value: string): string {
    const flat = value.split('\n').join(' ').trim();
    const stop = flat.indexOf('. ');
    const sentence = stop > 0 ? flat.slice(0, stop + 1) : flat;
    if (sentence.length <= HELP_MAX) return sentence;
    const cut = sentence.slice(0, HELP_MAX);
    const space = cut.lastIndexOf(' ');
    return `${cut.slice(0, space > 40 ? space : HELP_MAX).trimEnd()}…`;
}

function guidanceOf(raw: Loose): Pick<FillField, 'help' | 'details' | 'suggestion'> {
    const instructions = text(raw.instructions) || text(raw.help);
    const help = text(raw.summary) || firstSentence(instructions);
    const details = instructions && instructions !== help ? instructions : '';
    const hasDefault = raw.default !== undefined && raw.default !== null && raw.default !== '';
    return { ...(help ? { help } : {}), ...(details ? { details } : {}), ...(hasDefault ? { suggestion: raw.default } : {}) };
}

function calculationOf(raw: unknown): Pick<FillField, 'calculate'> {
    if (!isObject(raw) || raw.op !== 'sum' || typeof raw.list !== 'string' || typeof raw.field !== 'string') return {};
    return { calculate: { op: 'sum', list: raw.list, field: raw.field } };
}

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

const isRequest = (r: unknown): r is ValueRequest => isObject(r) && typeof r.id === 'string' && typeof r.assigneeId === 'string' && Array.isArray(r.fields);
const isNote = (n: unknown): n is FieldNote =>
    isObject(n) && typeof n.id === 'string' && typeof n.key === 'string' && typeof n.userId === 'string' && typeof n.text === 'string';
const isFinding = (f: unknown): f is FillFinding & { was?: string } =>
    isObject(f) && typeof f.key === 'string' && (f.kind === 'rewrite' || f.kind === 'doubt') && typeof f.reason === 'string';

/** The final check; with `values`, a remark on a value that changed since (`was`) is left out. */
function reviewFrom(raw: unknown, values?: Loose): FillReview | null {
    if (!isObject(raw) || typeof raw.at !== 'string') return null;
    const findings = list(raw.findings)
        .filter(isFinding)
        .filter((f) => !values || typeof f.was !== 'string' || f.was === JSON.stringify(values[f.key] ?? null))
        .map((f) => ({ key: f.key, kind: f.kind, reason: f.reason, ...(typeof f.suggestion === 'string' ? { suggestion: f.suggestion } : {}) }));
    return { at: raw.at, checked: typeof raw.checked === 'number' ? raw.checked : 0, findings };
}

/** The four, from a route's answer (or a document's settings, with its `values`). */
export function teamOf(body: unknown, values?: Loose): FillTeam {
    const b = isObject(body) ? body : {};
    return {
        requests: list(b.requests).filter(isRequest),
        filledBy: isObject(b.filledBy) ? (b.filledBy as FilledBy) : {},
        notes: list(b.notes).filter(isNote),
        review: reviewFrom(b.review, values),
    };
}

export const isOpenRequest = (r: ValueRequest): boolean => !r.doneAt && !r.cancelledAt;

export function fillDocumentOf(body: unknown, id: string): FillDocument {
    const doc = isObject(body) && isObject(body.document) ? body.document : {};
    const contract = isObject(doc.contract) ? doc.contract : {};
    const settings = isObject(doc.settings) ? doc.settings : {};
    const values = isObject(settings.sampleValues) ? { ...settings.sampleValues } : {};
    const link = isObject(settings.templateFill) ? settings.templateFill : {};
    return {
        id,
        name: text(doc.name),
        format: doc.docType === 'presentation' ? 'pptx' : 'pdf',
        editable: doc.editable !== false,
        fields: list(contract.parameters)
            .map(fieldOf)
            .filter((f): f is FillField => !!f),
        values,
        finished: typeof link.finishedAt === 'string',
        projectId: typeof doc.projectId === 'string' && doc.projectId ? doc.projectId : null,
        team: teamOf({ filledBy: settings.filledBy, review: settings.fillReview, notes: settings.fieldNotes, requests: settings.valueRequests }, values),
        versionId: typeof doc.versionId === 'string' ? doc.versionId : null,
    };
}

export function progressOf(body: unknown): FillProgress {
    const b = isObject(body) ? body : {};
    return {
        values: isObject(b.values) ? b.values : {},
        missingRequired: list(b.missingRequired) as FillProgress['missingRequired'],
        issues: list(b.issues) as string[],
        rejected: list(b.rejected) as FillProgress['rejected'],
        complete: b.complete === true,
        filled: typeof b.filled === 'number' ? b.filled : 0,
        total: typeof b.total === 'number' ? b.total : 0,
        finished: b.finished === true,
        team: teamOf(b),
        versionId: typeof b.versionId === 'string' ? b.versionId : null,
    };
}

/** The document with what is filled in so far; `gaps` the keys still empty. */
export interface FilledPreview {
    html: string;
    gaps: string[];
}

export function previewOf(body: unknown): FilledPreview {
    const b = isObject(body) ? body : {};
    return { html: text(b.html), gaps: list(b.gaps).filter((k): k is string => typeof k === 'string') };
}

export type FillSourceKind = 'meeting' | 'document';
export interface FillProposal {
    key: string;
    value: unknown;
}
export interface FillProposals {
    source: { kind: FillSourceKind; name: string };
    proposals: FillProposal[];
}

export function proposalsOf(body: unknown, kind: FillSourceKind): FillProposals {
    const b = isObject(body) ? body : {};
    const source = isObject(b.source) ? { kind, name: text(b.source.name) } : { kind, name: '' };
    const proposals = list(b.proposals).filter((p): p is FillProposal => isObject(p) && typeof p.key === 'string');
    return { source, proposals: proposals.map((p) => ({ key: p.key, value: p.value })) };
}
