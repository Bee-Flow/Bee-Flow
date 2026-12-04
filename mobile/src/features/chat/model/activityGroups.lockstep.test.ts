/** DIFFERENTIAL lockstep: the fold of a run of image steps against the web's activityGroups.ts. */

import { loadWebModule } from '@/shared/testing/webModule';

import { groupSteps, runTitle } from './activityGroups';

const web = loadWebModule<{
    groupSteps: (names: (string | undefined)[], statuses: string[]) => unknown;
    runTitle: (name: string, count: number, t: (key: string, fallback: string, vars?: { count?: number | string }) => string) => string;
}>('components/chat/MessageItem/activityGroups.ts');

const CASES: [(string | undefined)[], string[]][] = [
    [['crop_image', 'crop_image', 'crop_image'], ['done', 'done', 'done']],
    [['crop_image', 'crop_image', 'crop_image'], ['done', 'done', 'failed']],
    [['crop_image', 'crop_image'], ['running', 'done']],
    [['generate_image', 'crop_image', 'crop_image', 'serper_search', 'crop_image'], ['done', 'done', 'done', 'done', 'done']],
    [['serper_search', 'serper_search'], ['done', 'done']],
    [[undefined, undefined], ['done', 'done']],
    [[], []],
];

describe('the folded runs match the web', () => {
    it.each(CASES)('groups %j with %j the same', (names, statuses) => {
        expect(groupSteps(names, statuses)).toEqual(web.groupSteps(names, statuses));
    });

    it('titles a run the same', () => {
        const say = (key: string, fallback: string, vars?: { count?: number | string }) => `${key}|${fallback.replace('{count}', String(vars?.count))}`;
        for (const name of ['crop_image', 'generate_image']) expect(runTitle(name, 9, say)).toBe(web.runTitle(name, 9, say));
        expect(runTitle('crop_image', 9, null)).toBe('Cropped 9 images');
    });
});
