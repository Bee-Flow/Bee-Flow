/** Whose hand-off this task's owner decides: a colleague's task that starts after it, and asks. */

import { followersOf, type DeskMember } from './desks';

const m = (over: Partial<DeskMember>): DeskMember => ({ scheduleId: 'x', title: 'X', ownerName: 'Bo', mine: false, accepted: true, after: 'c1', deskRole: null, handOff: 'waiting', decidesHandOff: true, ...over });

describe('followersOf', () => {
    it('keeps only the tasks after this one whose hand-off its owner decides', () => {
        const members = [m({ scheduleId: 'a' }), m({ scheduleId: 'b', after: 'other' }), m({ scheduleId: 'c', decidesHandOff: false }), m({ scheduleId: 'd', handOff: null })];
        expect(followersOf({ desk: { id: 'd', name: 'D', isOwner: false, ownerName: '' }, members, roles: [] }, 'c1').map((f) => f.scheduleId)).toEqual(['a']);
        expect(followersOf(null, 'c1')).toEqual([]);
    });
});
