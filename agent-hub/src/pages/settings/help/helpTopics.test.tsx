import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { morePlaces, type MoreAccess } from '@/authedApp/morePlaces';
import { withQueryClient } from '@/test/queryWrapper';
import { HELP_GROUPS, HELP_TOPICS, matchTopics, topicsFor } from './helpTopics';
import MenuPicture, { spotTarget } from './MenuPicture';
import type { HelpAccess } from './useHelpAccess';

const t = (_key: string, fallback?: string) => fallback ?? _key;

const ALL_MORE: MoreAccess = { meetings: true, apps: true, forms: true, webpages: true, approvals: true, learning: true, simpleMode: false, isMobile: false };

const person = (over: Partial<HelpAccess> = {}): HelpAccess => ({
    user: { id: 'u1', username: 'sam', displayName: 'Sam', permissions: ['all'] } as HelpAccess['user'],
    projects: true, meetings: true, more: morePlaces(t, ALL_MORE), studio: true, admin: true,
    buildsAgents: true, lookLocked: false, isMobile: false,
    ...over,
});

const NOBODY = person({ projects: false, meetings: false, more: [], studio: false, admin: false, buildsAgents: false, lookLocked: true });

describe('the guides of Help', () => {
    it('gives every guide a group that exists, steps, and a key for each text', () => {
        const groups = new Set(HELP_GROUPS.map((g) => g.id));
        for (const topic of HELP_TOPICS) {
            expect(groups.has(topic.group), topic.id).toBe(true);
            expect(topic.steps.length, topic.id).toBeGreaterThan(0);
            for (const [key] of [topic.title, topic.intro, ...topic.steps]) expect(key.startsWith(`help_member.how_${topic.id}.`), key).toBe(true);
        }
    });

    // The pictures are the menu's own components: when a row of a menu is renamed, moved or removed, the guide that
    // points at it fails here instead of pointing at nothing.
    it.each(HELP_TOPICS.flatMap((topic) => topic.route.map((spot, i) => ({ id: `${topic.id} #${i + 1}`, spot }))))('finds the row to click in the picture: $id', ({ spot }) => {
        render(withQueryClient(<MenuPicture spot={spot} access={person()} step={1} />));
        const frame = screen.getByTestId('help-picture-frame');
        const target = within(frame).getByTestId(spotTarget(spot));
        expect(frame.querySelector('[data-help-target]')).toBe(target);
    });

    it('shows someone only the guides about what their menu has', () => {
        const ids = topicsFor(NOBODY).map((topic) => topic.id);
        expect(ids).toEqual(expect.arrayContaining(['chat', 'files', 'search', 'agents', 'cowork', 'documents', 'account', 'memory']));
        for (const id of ['projects', 'tasks', 'meetings', 'apps', 'forms', 'webpages', 'approvals', 'learning', 'pin_more', 'studio', 'admin', 'own_agent', 'look']) {
            expect(ids, id).not.toContain(id);
        }
        expect(topicsFor(person()).map((topic) => topic.id)).toEqual(HELP_TOPICS.map((topic) => topic.id));
    });

    it('leaves out on a phone what a phone does not have', () => {
        const ids = topicsFor(person({ isMobile: true })).map((topic) => topic.id);
        expect(ids).not.toContain('edit_document');
        expect(ids).not.toContain('pin_more');
    });

    it('matches every word of a query against the title, the line and the steps', () => {
        const found = matchTopics(t, HELP_TOPICS, 'two-factor PASSWORD').map((topic) => topic.id);
        expect(found).toEqual(['account']);
        expect(matchTopics(t, HELP_TOPICS, '   ')).toHaveLength(HELP_TOPICS.length);
    });
});
