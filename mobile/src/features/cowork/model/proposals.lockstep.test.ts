/**
 * Cowork's proposals held to the web's: agent-hub components/cowork/coworkProposalModel.ts and `textLines` of
 * CoworkProposalDetails.tsx, run beside the port, the list read through the phone's reader.
 */

import ts from 'typescript';

import { loadWebModule, webSourceText } from '@/shared/testing/webModule';

import { autoFixed, madeFixed, openOffer, repairLine, replayLine, textLines } from './proposals';
import { readProposals } from '../api/proposals';

type T = (key: string, fallback: string, params?: Record<string, unknown>) => string;
const t: T = (_k, en, params) => en.replace(/\{(\w+)\}/g, (m, k: string) => (params && k in params ? String(params[k]) : m));

const web = loadWebModule<Record<string, (...args: unknown[]) => unknown>>('components/cowork/coworkProposalModel.ts');
/** `textLines` out of the web's JSX file: its own text up to the closing brace at the start of a line, types stripped. */
function webTextLines(): typeof textLines {
    const src = webSourceText('components/cowork/CoworkProposalDetails.tsx');
    const start = src.indexOf('export function textLines(');
    const fn = src.slice(start, src.indexOf('\n}\n', start) + 2).replace(/^export /, '');
    const js = ts.transpileModule(fn, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
    return new Function(`${js}\nreturn textLines;`)() as typeof textLines;
}
const details = { textLines: webTextLines() };

const replay = (same: number, differs: number, partial = 0) => ({ done: true, total: same + differs + partial, same, differs, partial, notReplayable: 0 });
const proposal = (over: Record<string, unknown>) => ({
    id: 'p', kind: 'repair', reasonCode: 'failed_twice', stepId: 's', stepTitle: 'Get mail', status: 'open', fingerprint: 'f'.repeat(64),
    createdAt: null, decidedAt: null, changes: [], widens: [], replay: null, undoVersion: null, ...over,
});
const LIST = [
    proposal({ id: 'a', kind: 'fixed_step', status: 'approved', undoVersion: 3 }),
    proposal({ id: 'b', kind: 'fixed_step', status: 'open', replay: replay(4, 1) }),
    proposal({ id: 'c', reasonCode: 'wiring_fixed', status: 'approved', undoVersion: 2 }),
    proposal({ id: 'd', reasonCode: 'reference_fixed', status: 'approved', undoVersion: null }),
    proposal({ id: 'e', reasonCode: 'owner_request', changes: [{ id: 's', title: 'Get mail', kind: 'fixed', change: 'changed', text: [{ before: 'a\nb', after: 'a\nc' }] }] }),
];

describe('the proposals of a task', () => {
    it('pick the offer and the undoable change the web picks', () => {
        const mine = readProposals({ proposals: LIST });
        for (const pickOne of ['openOffer', 'madeFixed', 'autoFixed'] as const) {
            const ours = { openOffer, madeFixed, autoFixed }[pickOne](mine)?.id ?? null;
            const theirs = (web[pickOne]!(LIST) as { id: string } | null)?.id ?? null;
            expect({ pickOne, ours }).toEqual({ pickOne, ours: theirs });
        }
        for (const order of [LIST.slice().reverse(), LIST.slice(2)]) {
            expect(madeFixed(readProposals({ proposals: order }))?.id ?? null).toBe((web.madeFixed!(order) as { id: string } | null)?.id ?? null);
        }
    });

    it('say why a repair is offered and how its replay went in the web words', () => {
        for (const reasonCode of ['reference_unresolved', 'wiring_broken', 'goal_under_target', 'failed_twice']) {
            expect(repairLine({ reasonCode, stepTitle: 'Get mail' }, t)).toBe(web.repairLine!({ reasonCode, stepTitle: 'Get mail' }, t));
        }
        for (const r of [null, replay(0, 0), replay(1, 0), replay(0, 1), replay(3, 2, 1)]) {
            for (const asked of [false, true]) expect(replayLine(r, t, asked)).toBe(web.replayLine!(r, t, asked));
        }
    });

    it('show a changed text line by line as the web does', () => {
        for (const text of [{ before: 'a\nb\nc', after: 'a\nc\nd' }, { before: '', after: 'new' }, { before: 'x\n\ny', after: 'y\nx' }]) {
            expect(textLines(text)).toEqual(details.textLines(text));
        }
    });

    it('drop an entry the server sent without an id, and read a missing list as none', () => {
        expect(readProposals({ proposals: [proposal({ id: '' }), proposal({ id: 'k' })] }).map((p) => p.id)).toEqual(['k']);
        expect(readProposals(null)).toEqual([]);
    });
});
