/** Data that belongs to a single mounted app. Only QueueSummary and explicit
 * action results enter the formula scope. Files, names and page text stay here. */
export type Language = 'eng' | 'nld' | 'deu' | 'fra' | 'nld+eng';
export interface Box { x: number; y: number; width: number; height: number }
export interface Word extends Box { text: string }
export interface Region extends Box {
    kind: 'manual' | 'template' | 'contact' | 'term' | 'cover' | 'drawing';
}
export interface Template extends Box { page?: number; anchor?: string }
export interface Sheet {
    width: number;
    height: number;
    scan: boolean;
    codesUnavailable?: boolean;
    mixedContact?: boolean;
    ocr: 'none' | 'read' | 'empty' | 'unavailable';
    words: readonly Word[];
    regions: readonly Region[];
    approved: boolean;
}
export interface Plan {
    process: 'collect' | 'review' | 'ocr';
    language: Language;
    scanMode: 'auto' | 'always' | 'never';
    terms: string[];
    regions: Template[];
    contacts: boolean;
    drawingDetection?: boolean;
    hideDrawingNumbers?: boolean;
}
export interface Limits {
    maxFiles: number;
    maxBytes: number;
    accept: string;
}
export type Issue = 'access' | 'engine' | 'verification' | 'invalid' | 'locked' | 'large' | 'tooManyPages' | 'render' | 'expired' | 'ocr';
export type Stage = 'collected' | 'queued' | 'processing' | 'ready' | 'failed' | 'cancelled' | 'approved';
export interface FileItem {
    id: string;
    file: File;
    plan: Plan;
    stage: Stage;
    progress: number;
    error?: Issue;
    pages: readonly Sheet[];
}
export interface FileInfo {
    id: string;
    index: number;
    stage: Stage;
    pages: number;
    regions: number;
    scans: number;
    approved: boolean;
}
export interface QueueSummary {
    count: number;
    pending: number;
    ready: number;
    approved: number;
    failed: number;
    cancelled: number;
    scans: number;
    busy: boolean;
    selected: FileInfo | null;
}
export interface QueueState {
    items: readonly FileItem[];
    selected?: FileItem;
    summary: QueueSummary;
    template: Template[];
}
export type ReadFile = (file: File, plan: Plan, signal: AbortSignal, progress: (fraction: number) => void) => Promise<Sheet[]>;
export class LocalFileError extends Error {
    constructor(readonly reason: Issue) { super(reason); }
}
