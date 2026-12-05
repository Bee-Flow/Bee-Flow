/**
 * Contract readers for the fill-in form of a document made from a template
 * (server/routes/studioDocuments/templateValues.mts and valueRequests.mts):
 * the document with its fields (GET /api/studio-documents/:id, the contract
 * and what settings keep for the form), and where the filling stands, as every
 * route of the form answers it (`fillAnswer`). Read defensively, the web's way
 * (agent-hub api/templateFillApi.ts, templateFillTeamApi.ts).
 */

import { fieldOf, teamOf, type FillField, type FillTeam } from '../mirror/templateFillShape';

export { NO_TEAM, fieldOf, isOpenRequest, teamOf } from '../mirror/templateFillShape';
export type { FieldNote, FilledBy, FillField, FillFinding, FillReview, FillTeam, ValueRequest } from '../mirror/templateFillShape';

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
