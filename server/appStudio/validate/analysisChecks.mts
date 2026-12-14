/** Keep the definition validator usable without the server install in the frontend test suite. */
import { createRequire } from 'node:module';
import { AnalysisError, refuse, type AnalysisMapping, type Row } from '../analytics/values.mts';

const nodeRequire = createRequire(import.meta.url);
type Finding = { code: string; path: string; message: string; hint: string; severity: string };
type Validation = {
    pushE: (f: Finding) => void; pushW: (f: Finding) => void; dataRefsAsWarnings?: boolean;
    dataTables?: Map<string, Set<string>> | null;
};

/** Apply the same mapping rules at publish time, without evaluating formulas or reading rows. */
export function checkAnalysis(step: Row, path: string, ctx: Validation) {
    try {
        // Resolve the schema only for an analysis step. It depends on the server's Zod installation.
        const { analysisMapping } = nodeRequire('../analytics/settings.mts') as { analysisMapping: AnalysisMapping };
        const { source, fields } = analysisMapping(step);
        const known = source.kind === 'records' && ctx.dataTables?.get(String(source.tableId));
        const unknown = known && fields.find((key) => !known.has(key));
        if (unknown) refuse('analysis_field', 'A mapped column is missing from this table. Check the column names.');
    } catch (e) {
        if (!(e instanceof AnalysisError)) throw e;
        const finding = { code: 'action.' + e.code, path, message: e.message, hint: 'Check the source and settings in Data → Analysis.' };
        if (ctx.dataRefsAsWarnings) ctx.pushW({ ...finding, severity: 'warning' });
        else ctx.pushE({ ...finding, severity: 'error' });
    }
}
