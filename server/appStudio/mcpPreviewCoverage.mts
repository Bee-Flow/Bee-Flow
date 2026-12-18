/**
 * A preview keeps only counters. Match each planned group to a complete
 * receipt once, using a multiset so duplicate selections need separate
 * receipts. Keys live only in this worker. A missing receipt is unknown.
 */
import { sourceId } from './aiSourceReport.mts';
import { isObject } from './mcpRunActionPolicy.mts';
import type { Obj, Step } from './mcpRunActionPolicy.mts';
import type { StepResult } from './sequenceWalk.mts';

const list = (v: unknown): Obj[] => Array.isArray(v) ? v.filter(isObject) : [];
const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : 0;

function groupKey(ids: unknown): string | null {
    if (!Array.isArray(ids) || !ids.length || !ids.every((id) => typeof id === 'string')) return null;
    return sourceId('group', JSON.stringify([...ids].sort()));
}

// A receipt for part of a document can never discharge a whole-file
// group, a different interval or the same interval on a different revision.
function pageKey(doc: Obj, range: Obj) {
    return sourceId('pages', JSON.stringify([doc.sourceId, doc.fingerprint, doc.totalPages, range.start, range.end]));
}

function verifiedPageKey(doc: Obj) {
    const range = doc.range;
    if (!isObject(range) || doc.status !== 'read' || !Array.isArray(doc.pageNumbers)) return null;
    const start = count(range.start);
    const end = count(range.end);
    if (!start || end < start || doc.pageNumbers.length !== end - start + 1 ||
        doc.pageNumbers.some((n, i) => n !== start + i)) return null;
    return pageKey(doc, range);
}

export function previewCoverage(maxModelSteps: number) {
    const groups = new Map<string, number>();
    const totals = {
        maxModelSteps, modelAttempts: 0, modelFailures: 0, missingReports: 0, reports: 0, modelSkipped: 0, partialReports: 0,
        batchesPlanned: 0, batchesVerified: 0, plannedOmissions: 0, limitedSelections: 0, failedSelections: 0,
        filesSelected: 0, filesRead: 0, filesPartial: 0, filesSkipped: 0, filesUnreadable: 0,
        rowsSelected: 0, rowsIncluded: 0, rowsOmitted: 0, unplannedRanges: 0,
    };
    function remember(key: string | null) {
        totals.batchesPlanned++;
        // Bound bookkeeping for large nested loops. Untracked groups remain unverified.
        if (key && groups.size < 2000) groups.set(key, (groups.get(key) ?? 0) + 1);
    }
    function plan(value: Obj) {
        totals.plannedOmissions += list(value.omitted).length;
        if (value.atRowLimit || value.fileRowsAtLimit) totals.limitedSelections++;
        if (value.fileReadFailed || value.contextReadFailed) totals.failedSelections++;
        for (const batch of [...list(value.fileBatches), ...list(value.rowBatches)]) remember(groupKey(batch.sourceIds));
        for (const batch of list(value.pageBatches)) remember(pageKey(value, batch));
    }
    function verify(key: string | null) {
        const remaining = key && groups.get(key);
        if (!key || !remaining) return false;
        totals.batchesVerified++;
        if (remaining === 1) groups.delete(key);
        else groups.set(key, remaining - 1);
        return true;
    }
    function verifyDocuments(docs: Obj[]) {
        if (docs.some((d) => d.range)) {
            if (docs.length !== 1 || !verify(verifiedPageKey(docs[0]))) totals.unplannedRanges++;
        } else verify(groupKey(docs.map((doc) => doc.sourceId)));
    }
    function measure(report: Obj) {
        totals.reports++;
        if (!report.modelCalled) totals.modelSkipped++;
        if (report.partial) totals.partialReports++;
        totals.filesSelected += count(report.selected);
        totals.filesRead += count(report.read);
        totals.filesPartial += count(report.partiallyRead);
        totals.filesSkipped += count(report.skipped);
        totals.filesUnreadable += count(report.unreadable);
        const complete = report.modelCalled === true && report.partial === false;
        if (complete) verifyDocuments(list(report.documents));
        for (const ctx of list(report.contexts)) {
            totals.rowsSelected += count(ctx.selectedRows);
            totals.rowsIncluded += count(ctx.includedRows);
            totals.rowsOmitted += count(ctx.omittedRows);
            if (complete) verify(groupKey(ctx.rowSourceIds));
        }
    }
    function record(step: Step, result: StepResult) {
        const value = isObject(result.result) ? result.result : {};
        if (step.kind === 'ai_generate' && step.sourceBatches === true) {
            if (result.ok) plan(value);
            else totals.failedSelections++;
        } else if (!result.ok) totals.modelFailures++;
        // Only the executor's explicit envelope is trusted, never a field the model returned.
        else if (step.sourceReport === true && isObject(value.sourceReport)) measure(value.sourceReport);
        else totals.missingReports++;
    }
    function snapshot() {
        const batchesUnverified = totals.batchesPlanned - totals.batchesVerified;
        const inFlight = totals.modelAttempts - totals.modelFailures - totals.reports - totals.missingReports;
        const incomplete = !totals.reports || inFlight + totals.unplannedRanges + batchesUnverified + totals.partialReports + totals.missingReports + totals.modelFailures +
            totals.modelSkipped + totals.plannedOmissions + totals.limitedSelections + totals.failedSelections > 0;
        return { ...totals, batchesUnverified, inFlight, incomplete };
    }
    return { totals, record, snapshot };
}
