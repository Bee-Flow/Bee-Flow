/** A bounded prefix of private files and a single, keyed set of local record changes. */
import { isInputName } from './codeStepRules.mts';
import { groupError } from './transactionGroups.mts';

type Obj = Record<string, unknown>;
export type FileSubmission = { files: Obj[]; writes: Obj[] };

export function isFileSubmission(step: unknown): boolean {
    const s = step as Obj | null;
    return s?.kind === 'transaction' && s.prepareFiles === true;
}

export function isFileChild(kind: unknown): boolean {
    return kind === 'generate_file' || kind === 'generate_document';
}

function isRead(value: unknown): boolean {
    const kind = (value as Obj | null)?.kind;
    return kind === 'record' || kind === 'records' || kind === 'aggregate';
}

function fileError(child: Obj): string | null {
    if (child.attachToRecordId !== undefined || child.attachToFieldKey !== undefined) {
        return 'Save each generated file through a file field in this transaction. Remove direct attachment targets.';
    }
    if (child.kind === 'generate_document') {
        if (child.allowedImageUrls !== undefined) return 'Use local document resources in a file transaction.';
        if (child.format !== undefined && !['pdf', 'docx'].includes(String(child.format))) return 'Choose PDF or Word for the document.';
    } else {
        if (isRead(child.rows) || isRead(child.columns)) return 'Read the complete selection before the transaction and pass rows and columns as values.';
        if (child.format !== undefined && !['csv', 'xlsx'].includes(String(child.format))) return 'Choose CSV or XLSX for the spreadsheet.';
    }
    return null;
}

function checkResultName(child: Obj, names: Set<string>): string | null {
    if (!isFileChild(child.kind) && child.resultVar === undefined) return null;
    const name = child.resultVar;
    if (typeof name !== 'string' || !isInputName(name) || Object.hasOwn(Object.prototype, name) || names.has(name)) {
        return 'Give each file a result variable and keep all transaction result names distinct.';
    }
    names.add(name);
    return null;
}

function addPart(parts: FileSubmission, child: Obj, grouped: boolean): string | null {
    if (child.retry !== undefined || child.onError !== undefined || child.guard !== undefined) {
        return 'Set guards, retries and error handlers on the whole transaction.';
    }
    if (isFileChild(child.kind)) {
        if (parts.writes.length || parts.files.length === 2) return 'Put one or two file generators before all record writes.';
        const error = fileError(child);
        if (error) return error;
        parts.files.push(child);
    } else {
        const single = (child.kind === 'create_record' || child.kind === 'update_record') && child.filter == null;
        if (!single && !(grouped && child.kind === 'loop')) return 'After the files, use only create_record or update_record by ID.';
        parts.writes.push(child);
    }
    return null;
}

/** Used at validation and execution. Legacy transactions retain their own allowlist. */
export function splitFileSubmission(step: Obj): FileSubmission | string {
    if (step.idempotencyKey == null) return 'Give the transaction a stable, unique submission reference.';
    const parts: FileSubmission = { files: [], writes: [] };
    const names = new Set<string>();
    for (const raw of Array.isArray(step.steps) ? step.steps : []) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'Every transaction child must be a step.';
        const child = raw as Obj;
        const problem = checkResultName(child, names) ?? addPart(parts, child, step.groupRows === true);
        if (problem) return problem;
    }
    if (step.groupRows === true) {
        const issue = groupError(step, parts.writes);
        if (issue) return issue;
    }
    return parts.files.length && parts.writes.length ? parts : 'Prepare one or two files followed by at least one record write.';
}
