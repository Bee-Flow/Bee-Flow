// Who may invite people to a project (./useProjectShare.ts): the same rule the server applies.
import { describe, expect, it } from 'vitest';
import type { Project } from '@/api/queries/projects';
import { canInviteTo } from './useProjectShare';

const project = (editorsCanInvite: boolean | undefined): Project => ({ id: 'p', name: 'P', editorsCanInvite } as Project);

describe('canInviteTo', () => {
    it('lets the owner invite, always', () => {
        expect(canInviteTo(project(false), 'owner')).toBe(true);
    });

    it('lets an editor invite only when the project says editors may', () => {
        expect(canInviteTo(project(true), 'editor')).toBe(true);
        expect(canInviteTo(project(false), 'editor')).toBe(false);
        expect(canInviteTo(project(undefined), 'editor')).toBe(false);
    });

    it('never lets a viewer invite', () => {
        expect(canInviteTo(project(true), 'viewer')).toBe(false);
    });
});
