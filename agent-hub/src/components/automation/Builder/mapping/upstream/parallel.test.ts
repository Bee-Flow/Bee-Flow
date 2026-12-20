// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getPath } from '@shared/expr/path.mjs';
import { computeLoopBodyGroups, computeUpstreamGroups, eachField } from './index';

const http = (id: string) => ({ id, type: 'http_request' });
const branches = [[http('a')], [http('b'), http('c')]];
const group = { id: 'group', type: 'parallel', branches };

function fieldsOf(joinMode: string) {
    const definition = {
        trigger: { id: 'root', kind: 'manual' },
        steps: [{ ...group, joinMode }, { id: 'after', type: 'set' }],
        edges: [{ from: 'root', to: 'group' }, { from: 'group', to: 'after' }],
    };
    const merged = computeUpstreamGroups(definition, 'after', null).find(g => g.id === 'group');
    const paths = new Set<string>();
    const root = { steps: { group: { output: merged?.sample } } };
    eachField(merged?.fields, field => {
        paths.add(field.path);
        expect(getPath(root, field.path), field.path).toEqual(field.sample);
    });
    return paths;
}

describe('parallel group bindings', () => {
    it('offers every branch result at its own index, plus the first accepted result for an early join', () => {
        const paths = fieldsOf('all');
        expect(paths.has('steps.group.output.branches[1].output.body')).toBe(true);
        expect(paths.has('steps.group.output.branches[0].status')).toBe(true);
        expect(paths.has('steps.group.output.winner')).toBe(false);
        expect(fieldsOf('firstSuccess').has('steps.group.output.winner.output.body')).toBe(true);
    });

    it('lets a later step read only the outer scope and earlier work within this branch', () => {
        const outer = { id: 'outer', label: 'Outer', kind: 'trigger', basePath: 'trigger.output', fields: [] };
        const groups = computeLoopBodyGroups({ ...group, body: branches[1] }, 1, [outer], null, null, null);
        expect(groups.map(g => g.id)).toEqual(['outer', 'b']);
    });
});
