/**
 * Schema 4 gives a sequence step a stable id, `sid` (server/appStudio/stepIds.mts). The phone
 * reads such an app as it reads one without: the step walk and its ordinals ignore the key, the
 * step clean-ups keep it, and the catalogue's accepted versions include 4.
 */

import { readCatalog } from '@/features/app-studio/api/readersApps';

import { stripSteps } from '../ops/steps';
import type { ActionStep } from '../types';
import { buildStepIndexMap, flattenSteps, normalizeSequence } from './stepIndex';

const plain: ActionStep[] = [
    { kind: 'toast', message: 'one' },
    { kind: 'condition', expr: 'true', then: [{ kind: 'toast', message: 'two' }], else: [{ kind: 'navigate', screenId: 'scr_a' }] },
    { kind: 'toast', message: 'three' },
];
const withSids: ActionStep[] = [
    { kind: 'toast', message: 'one', sid: 's_aaaa01' },
    { kind: 'condition', expr: 'true', then: [{ kind: 'toast', message: 'two', sid: 's_aaaa03' }], else: [{ kind: 'navigate', screenId: 'scr_a', sid: 's_aaaa04' }], sid: 's_aaaa02' },
    { kind: 'toast', message: 'three', sid: 's_aaaa05' },
];

describe('a step with a sid (schema 4)', () => {
    it('walks to the same ordinals as the same steps without one', () => {
        const kinds = (steps: ActionStep[]) => flattenSteps(normalizeSequence({ kind: 'sequence', steps })).map((s) => s.kind);
        expect(kinds(withSids)).toEqual(kinds(plain));
        expect([...buildStepIndexMap(withSids).values()]).toEqual([...buildStepIndexMap(plain).values()]);
    });

    it('keeps its sid through a step clean-up', () => {
        const out = stripSteps(withSids, (step) => step.kind === 'navigate');
        expect(out.map((s) => s.sid)).toEqual(['s_aaaa01', 's_aaaa02', 's_aaaa05']);
        expect((out[1]?.then as ActionStep[] | undefined)?.[0]?.sid).toBe('s_aaaa03');
    });

    it('reads a catalogue that accepts schema 4', () => {
        expect(readCatalog({ schemaVersion: 2, acceptedSchemaVersions: [1, 2, 3, 4] }).acceptedSchemaVersions).toEqual([1, 2, 3, 4]);
    });
});
