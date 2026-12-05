/** TEXTUAL lockstep: the weekday names and the offer's sentences against the web's CoworkHabitChip.tsx. */

import fs from 'node:fs';

import { AGENT_HUB_SRC } from '@/shared/testing/webModule';

import { WEEKDAYS } from './coworkOffer';

const SRC = fs.readFileSync(`${AGENT_HUB_SRC}/components/cowork/CoworkHabitChip.tsx`, 'utf8');
const CHIP = fs.readFileSync(`${__dirname}/../components/cowork/CoworkHabitChip.tsx`, 'utf8');

describe('the Cowork offer matches the web', () => {
    it('says the weekdays under the same keys, from Sunday', () => {
        const web = [...SRC.matchAll(/\['(cowork_habits\.day\.\d)', '(\w+)'\]/g)].map((m) => [m[1], m[2]]);
        expect(web).toHaveLength(7);
        expect(WEEKDAYS.map(([key, en]) => [key, en])).toEqual(web);
    });

    it.each([
        ['assignments.offer.weekly', 'You ask this every {day}. Make this an assignment?'],
        ['assignments.offer.make', 'Make this an assignment'],
        ['cowork_panels.chip.not_now', 'Not now'],
    ])('says %s the same', (key, en) => {
        expect(SRC).toContain(`'${key}', '${en}'`);
        expect(CHIP).toContain(`'${key}'`);
        expect(CHIP).toContain(`'${en}'`);
    });
});
