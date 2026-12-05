/** Sharing a task: one colleague answers at most, the earlier one keeps Can see, and names never fall back to an id. */

import { freeColleagues, grantsOf, nameOf, replacedApprover, sharedWithLine, withAccess, withoutAccess, type Share } from './people';

const ANN: Share = { userId: 'u1', role: 'approver', name: 'Ann' };
const BO: Share = { userId: 'u2', role: 'viewer', name: 'Bo' };

describe('people', () => {
    it('gives Can answer to one colleague, and the earlier one keeps Can see', () => {
        expect(replacedApprover([ANN, BO], 'u2', 'approver')).toEqual(ANN);
        expect(replacedApprover([ANN, BO], 'u1', 'approver')).toBeNull();
        expect(replacedApprover([ANN, BO], 'u2', 'viewer')).toBeNull();
        expect(withAccess([ANN, BO], 'u2', 'approver')).toEqual([{ ...ANN, role: 'viewer' }, { ...BO, role: 'approver' }]);
    });

    it('adds a colleague at the end with their name, and stops sharing with one', () => {
        expect(withAccess([ANN], 'u3', 'viewer', 'Cy')).toEqual([ANN, { userId: 'u3', role: 'viewer', name: 'Cy' }]);
        expect(withoutAccess([ANN, BO], 'u1')).toEqual([BO]);
    });

    it('sends the grants only', () => {
        expect(grantsOf([ANN])).toEqual([{ userId: 'u1', role: 'approver' }]);
    });

    it('names a colleague from the list, the share, or a neutral word', () => {
        expect(nameOf('u1', [{ id: 'u1', name: 'Ann B.' }], [ANN], 'a colleague')).toBe('Ann B.');
        expect(nameOf('u1', [], [ANN], 'a colleague')).toBe('Ann');
        expect(nameOf('u9', [], [ANN], 'a colleague')).toBe('a colleague');
    });

    it('lists who it is not shared with yet, and who it is', () => {
        expect(freeColleagues([{ id: 'u1', name: 'Ann' }, { id: 'u3', name: 'Cy' }], [ANN])).toEqual([{ id: 'u3', name: 'Cy' }]);
        expect(sharedWithLine([ANN, BO])).toBe('Ann, Bo');
        expect(sharedWithLine([{ ...ANN, name: null }])).toBe('1');
        expect(sharedWithLine([])).toBeNull();
    });
});
