// GENERATED from agent-hub/src/components/automation/Builder/mapping/upstream/parallelShape.ts by scripts/gen-shared-mirror.mjs — do not edit
import { appendKey } from '@/shared/expr';
import type { Field } from './fieldTree';
import { sampleToFields } from './sampleFields';

/** A parallel group exposes only the last output of each branch. Numeric
 * paths keep two different branches with a field of the same name separate. */
export function parallelShape(id: string, label: string, joinMode: unknown, outputs: unknown[]) {
    const basePath = `steps.${id}.output`;
    const listPath = appendKey(basePath, 'branches');
    const branches = outputs.map((output, branchIndex) => ({ branchIndex, status: 'success', output }));
    const fields: Field[] = [{ key: 'branches', path: listPath, sample: branches }];
    const sample: Record<string, unknown> = { branches };
    if (joinMode === 'firstSuccess' && branches.length) {
        sample.winner = branches[0];
        const path = appendKey(basePath, 'winner');
        fields.push({ key: 'winner', path, sample: sample.winner, children: sampleToFields(branches[0], path) });
    }
    branches.forEach((result, index) => {
        const path = appendKey(listPath, index);
        fields.push({ key: `branches[${index}]`, path, sample: result, children: sampleToFields(result, path) });
    });
    return { id, label, kind: 'parallel', basePath, sample, fields };
}
