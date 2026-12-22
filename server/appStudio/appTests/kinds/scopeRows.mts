/** Resolve explicit row references only inside a test copy. */
import { readRef } from '../../goLive/fixtures.mts';
import { TestDataError, type TestScene } from '../../goLive/twin.mts';
import { isObject } from '../../mcpRunActionPolicy.mts';
import type { CheckedTest } from '../testSpec.mts';
import type { Obj } from '../testTypes.mts';

/** A `{ "$ref": "<table>.<key>" }` anywhere in the scope, read as the named row of the twin. */
export async function scopeWithRows(scope: CheckedTest['spec']['scope'], scene: TestScene): Promise<CheckedTest['spec']['scope']> {
    const read = async (v: unknown, depth: number): Promise<unknown> => {
        if (depth > 32) {
            if (hasRowRef(v)) throw new TestDataError('The test row reference is nested too deeply in scope.', 'studio_tests.err_scope_ref', {});
            return v;
        }
        if (Array.isArray(v)) return Promise.all(v.map((x) => read(x, depth + 1)));
        if (!isObject(v)) return v;
        if (typeof v.$ref === 'string' && Object.keys(v).length === 1) {
            const ref = readRef(v);
            const row = ref && await scene.row(ref.table, ref.key);
            if (!row) throw new TestDataError('The test refers to a missing test row. Check the table and row key in scope.', 'studio_tests.err_scope_ref', {});
            return row;
        }
        const out: Obj = Object.create(null);
        for (const [k, x] of Object.entries(v)) out[k] = await read(x, depth + 1);
        return out;
    };
    return await read(scope, 0) as CheckedTest['spec']['scope'];
}

/** A row reference cannot be resolved by the owner-only fallback. */
export function hasRowRef(value: unknown): boolean {
    const pending = [value];
    while (pending.length) {
        const v = pending.pop();
        if (isObject(v) && typeof v.$ref === 'string' && Object.keys(v).length === 1) return true;
        if (isObject(v) || Array.isArray(v)) for (const child of Object.values(v)) pending.push(child);
    }
    return false;
}
