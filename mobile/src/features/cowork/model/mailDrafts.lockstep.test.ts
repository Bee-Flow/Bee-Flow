/**
 * The drafts' words held to the web's: statusWords and totalsLine of agent-hub
 * components/cowork/task/CoworkTaskDrafts.tsx, run beside the port.
 */

import { loadWebFunctions } from '@/shared/testing/webModule';

import { DRAFT_STATUSES, statusWords, totalsLine, type MailDraftTotals } from './mailDrafts';

type T = (key: string, fallback: string, vars?: Record<string, unknown>) => string;
const t: T = (key, fallback, vars = {}) => `${key}|${fallback.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k]))}`;

const web = loadWebFunctions<{ statusWords: (s: string, t: T) => string; totalsLine: (x: MailDraftTotals, t: T) => string }>(
    'components/cowork/task/CoworkTaskDrafts.tsx',
    ['statusWords', 'totalsLine'],
);

const TOTALS: MailDraftTotals[] = [
    { drafts: 0, waiting: 0, sentUnchanged: 0, sentEdited: 0, gone: 0, withFiguresToCheck: 0 },
    { drafts: 12, waiting: 1, sentUnchanged: 7, sentEdited: 3, gone: 1, withFiguresToCheck: 2 },
    { drafts: 3, waiting: 3, sentUnchanged: 0, sentEdited: 0, gone: 0, withFiguresToCheck: 0 },
];

describe('the drafts of a mail task', () => {
    it('says what became of a draft as the web does', () => {
        for (const status of [...DRAFT_STATUSES, 'unknown']) expect(statusWords(status as never, t)).toBe(web.statusWords(status, t));
    });

    it('counts them as the web does', () => {
        for (const totals of TOTALS) expect(totalsLine(totals, t)).toBe(web.totalsLine(totals, t));
    });
});
