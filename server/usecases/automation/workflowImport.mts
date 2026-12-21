/** Stateless conversion. The file is parsed again on explicit commit. A
 * selected draft and its report use the same transaction and activation
 * checks as the Windmill importer. */
import { createRequire } from 'node:module';
import { InputError, MAX_FLOWS, readWorkflows } from '../../automation/importers/workflows/read.mts';
import { n8nFlow } from '../../automation/importers/workflows/n8n.mts';
import { powerFlow } from '../../automation/importers/workflows/powerAutomate.mts';
import { commitConverted, previewOf, windmillLimits } from './windmillImport.mts';
import type { Conversion } from './windmillImport.mts';
import type { ImportContext } from './importEnvelope.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };

export async function convertWorkflows(buffer: Buffer) {
    try {
        const { kind, flows } = await readWorkflows(buffer);
        const convert = kind === 'n8n' ? n8nFlow : powerFlow;
        const conversion: Conversion = {
            flows: flows.map((flow, index) => convert(flow, index + 1)),
            generations: new Map(), notMigrated: [], readWarnings: [], notes: [],
        };
        const sourceKind = kind === 'n8n' ? 'n8n_upload' : 'power_automate_upload';
        return { sourceKind, conversion } as const;
    } catch (error) {
        if (!(error instanceof InputError)) throw error;
        throw new HttpError(400, 'import.workflows.unreadable', error.message);
    }
}

interface Request {
    mode: 'preview' | 'commit';
    select?: string;
    context: () => Promise<ImportContext>;
}

/** Unspecified selection must never mean "import every flow". */
function selection(raw: string | undefined, choices: string[]) {
    const invalid = new HttpError(400, 'import.workflows.selection', 'Select one or more flows from this preview.');
    let value: unknown;
    try { value = JSON.parse(raw ?? 'null'); } catch { throw invalid; }
    if (!Array.isArray(value) || !value.length || value.length > MAX_FLOWS
        || !value.every(id => typeof id === 'string' && choices.includes(id))) throw invalid;
    return [...new Set<string>(value)];
}

export async function importWorkflows(buffer: Buffer, request: Request) {
    const { sourceKind, conversion } = await convertWorkflows(buffer);
    const preview = previewOf(conversion);
    const { mode } = request;
    if (mode === 'preview') return { mode, sourceKind, ...preview };
    const select = selection(request.select, preview.flows.filter(f => f.importable).map(f => f.path));
    const ctx = await request.context();
    const results = await commitConverted(conversion, { sourceKind, select, limits: { ...windmillLimits(), maxFlows: MAX_FLOWS }, ctx });
    return { mode, sourceKind, ...preview, results };
}
