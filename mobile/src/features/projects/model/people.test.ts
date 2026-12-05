/**
 * A project's people in words: names when the member list gives them, the
 * kind of member when it does not, and the caller's own share (the one they can leave).
 */

import { translate } from '@/core/i18n';

import { memberTitle, nameResolver, ownShare, roleLabel, taskPeople } from './people';
import type { ProjectShare } from './types';

function share(over: Partial<ProjectShare>): ProjectShare {
    return {
        id: 's1',
        projectId: 'p1',
        sharedWithType: 'user',
        sharedWithId: 'u2',
        permission: 'editor',
        createdAt: null,
        ...over,
    };
}

describe('nameResolver', () => {
    const nameFor = nameResolver({ people: { u1: 'Ada', u2: 'Grace' }, groups: { g1: 'Finance' } });

    it('names people and groups from the member list', () => {
        expect(nameFor({ sharedWithType: 'user', sharedWithId: 'u1' })).toBe('Ada');
        expect(nameFor({ sharedWithType: 'group', sharedWithId: 'g1' })).toBe('Finance');
    });

    it('looks groups up among groups, and answers null for someone it does not name', () => {
        expect(nameFor({ sharedWithType: 'group', sharedWithId: 'u1' })).toBeNull();
        expect(nameFor({ sharedWithType: 'user', sharedWithId: 'g1' })).toBeNull();
        expect(nameFor({ sharedWithType: 'user', sharedWithId: 'nobody' })).toBeNull();
    });

    it('resolves nothing without a member list', () => {
        expect(nameResolver(undefined)({ sharedWithType: 'user', sharedWithId: 'u1' })).toBeNull();
    });
});

describe('memberTitle', () => {
    const nameFor = nameResolver({ people: { u2: 'Grace' }, groups: {} });

    it('says You for the caller, a name when known, and the kind of member otherwise', () => {
        expect(memberTitle(share({ sharedWithId: 'me' }), 'me', nameFor, translate)).toBe('You');
        expect(memberTitle(share({}), 'me', nameFor, translate)).toBe('Grace');
        expect(memberTitle(share({ sharedWithId: 'x' }), 'me', nameFor, translate)).toBe('A colleague');
        expect(memberTitle(share({ sharedWithType: 'group', sharedWithId: 'g' }), 'me', nameFor, translate)).toBe('A group');
    });
});

describe('roleLabel and ownShare', () => {
    it('names each role in the web words', () => {
        expect(['owner', 'editor', 'viewer'].map((r) => roleLabel(r as ProjectShare['permission'], translate))).toEqual([
            'owner',
            'editor',
            'viewer',
        ]);
    });

    it('finds only a PERSON share of the caller — a group cannot be left', () => {
        const members = [share({ id: 'g', sharedWithType: 'group', sharedWithId: 'me' }), share({ id: 'mine', sharedWithId: 'me' })];
        expect(ownShare(members, 'me')?.id).toBe('mine');
        expect(ownShare(members, undefined)).toBeNull();
        expect(ownShare([share({})], 'me')).toBeNull();
    });
});

describe('taskPeople', () => {
    it('offers the owner and every person on the project by name, never a group', () => {
        const members = {
            ownerId: 'me',
            members: [share({ sharedWithId: 'u2' }), share({ id: 's2', sharedWithType: 'group', sharedWithId: 'g1' }), share({ id: 's3', sharedWithId: 'u3' })],
            people: { u2: 'Grace' },
            groups: { g1: 'Finance' },
        };
        expect(taskPeople(members, 'me', translate)).toEqual([
            { id: 'me', name: 'You' },
            { id: 'u2', name: 'Grace' },
            { id: 'u3', name: 'A colleague' },
        ]);
        expect(taskPeople(undefined, 'me', translate)).toEqual([]);
    });
});
