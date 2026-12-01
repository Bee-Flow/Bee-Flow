// What the workspace panel of a designed document works with: the document's
// contract (its fields and sections), its settings, and Bee's proposals.

type ParamValue = string | number | boolean | readonly string[] | undefined;
type ListRows = Record<string, AnyValue>[];
export type AnyValue = ParamValue | ListRows;
export interface ParameterDef {
    key: string;
    type: string;
    label?: string;
    summary?: string;
    instructions?: string;
    required?: boolean;
    options?: string[];
    example?: string | Record<string, unknown>;
    default?: string | number | boolean;
    fields?: ParameterDef[];
    /** Worked out by the document (a total): kept as it is, never typed. */
    calculate?: { op: string; list: string; field: string };
}
export interface Condition {
    all?: Condition[];
    any?: Condition[];
    parameter?: string;
    operator?: string;
    value?: AnyValue;
}
interface SectionDef {
    id: string;
    title: string;
    summary?: string;
    condition?: Condition | null;
    source?: { versionId: string };
}
export interface Contract {
    instructions?: string;
    parameters?: ParameterDef[];
    sections?: SectionDef[];
}
export interface DocSettings {
    contract: Contract;
    design?: Record<string, string | number | boolean>;
    deck?: Record<string, string>;
    sampleValues?: Record<string, AnyValue>;
    sectionOverrides?: Record<string, string>;
}
export interface DraftState { settings: DocSettings; kind: string; visibility: string; versionId?: string; bodyHtml?: string; css?: string }
export interface WorkspaceResult {
    message?: string;
    valid?: boolean;
    issues?: { message: string }[];
    sections?: { id: string; title: string; state: string; reason?: string }[];
    html?: string;
}
export interface Proposal {
    html?: string;
    previewOnly?: boolean;
    validation?: WorkspaceResult;
    explanation?: string;
    suggestions?: { sectionId: string; choice: string; reason?: string }[];
    patch?: { settings?: DocSettings } & Record<string, unknown>;
    expectedVersionId?: string;
}
export interface LibraryEntry { id: string; name: string }
export interface UpdateEntry { sectionId?: string; name: string }
export interface HistoryEntry { role: string; content: string | undefined }
