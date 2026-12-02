// The skills on for the next message, as one quiet pill under the box (./ActiveSkillChips.tsx). The network is the seam.
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import ActiveSkillsPill from './ActiveSkillChips';

const SKILLS = [{ id: 's1', name: 'Plain language' }, { id: 's2', name: 'House style' }, { id: 's3', name: 'Check figures' }];
afterEach(() => vi.unstubAllGlobals());

describe('ActiveSkillsPill', () => {
    it('says how many skills are on, the agent\'s own and this chat\'s, once each, with their names on hover', async () => {
        stubRecordingFetch(({ url }) => jsonResponse(url.includes('/api/skills') ? SKILLS : {}));
        renderWithClient(<ActiveSkillsPill attachedSkillIds={['s1', 's2']} activeSkillIds={['s2', 's3']} />);
        const pill = await screen.findByTestId('composer-pill-skills');
        expect(pill).toHaveTextContent('3 skills on');
        expect(pill).toHaveAttribute('title', 'Skills on: Plain language, House style, Check figures. Change them under +.');
        // A statement, not a control: nothing to press here.
        expect(pill.tagName).not.toBe('BUTTON');
    });

    it('is not there when no skill is on', () => {
        stubRecordingFetch(() => jsonResponse(SKILLS));
        renderWithClient(<ActiveSkillsPill />);
        expect(screen.queryByTestId('composer-pill-skills')).toBeNull();
    });
});
