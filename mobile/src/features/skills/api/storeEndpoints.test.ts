/** The store's calls: the paths and bodies the web's store sends, none retried. */

import { api } from '@/core/api/client';

import { attachSkillToAgent, copySkill, getSkillStoreStats, listOwnAgents } from './storeEndpoints';

jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());

const get = api.get as jest.Mock;
const post = api.post as jest.Mock;
const put = api.put as jest.Mock;

beforeEach(() => jest.resetAllMocks());

describe('skill store endpoints', () => {
    it('reads the stats, defaulting what is missing', async () => {
        get.mockResolvedValue({ stats: { a: { uses: 3, lastUsedByMeAt: '2026-01-01' }, b: {} } });
        expect(await getSkillStoreStats()).toEqual({
            a: { uses: 3, lastUsedByMeAt: '2026-01-01' },
            b: { uses: 0, lastUsedByMeAt: null },
        });
    });

    it('copies by id with the suggested name, once', async () => {
        post.mockResolvedValue({ id: 'new', name: 'X (copy)' });
        expect(await copySkill('a b', 'X (copy)')).toEqual({ id: 'new', name: 'X (copy)' });
        expect(post).toHaveBeenCalledWith('/api/skills/a%20b/copy', { name: 'X (copy)' }, { retry: false });
    });

    it('lists only your own agents', async () => {
        get.mockResolvedValue([{ id: '1', name: 'Mine', owner_id: 'u1' }, { id: '2', name: 'Theirs', owner_id: 'u2' }]);
        expect(await listOwnAgents('u1')).toEqual([{ id: '1', name: 'Mine' }]);
    });

    it('attaches with the revision it read, and says when the agent is published', async () => {
        get.mockResolvedValue({ can_edit: true, rev: 4, published_version: 2, config: { attachedSkillIds: ['x'], other: 1 } });
        expect(await attachSkillToAgent('a1', 's1')).toEqual({ result: 'attached', published: true });
        expect(get).toHaveBeenCalledWith('/agents/a1', expect.objectContaining({ query: { draft: '1' } }));
        expect(put).toHaveBeenCalledWith('/agents/a1', { config: { attachedSkillIds: ['x', 's1'], other: 1 }, baseVersion: 4 }, { retry: false });
    });

    it('leaves an agent alone that already has it or that you may not change', async () => {
        get.mockResolvedValue({ can_edit: true, rev: 1, config: { attachedSkillIds: ['s1'] } });
        expect((await attachSkillToAgent('a1', 's1')).result).toBe('already');
        get.mockResolvedValue({ can_edit: false, rev: 1, config: {} });
        expect((await attachSkillToAgent('a1', 's1')).result).toBe('not_editable');
        expect(put).not.toHaveBeenCalled();
    });
});
