import { render, screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, beforeEach } from 'vitest';
import ChatActivity from './ChatActivity';
import { groupSteps } from './activityGroups';
import { describeChatTool } from './chatToolCallDisplay';

const crop = (n: number) => ({ name: 'crop_image', args: { image: 'asset:sheet' }, status: 'done', filename: `ai-${n}.webp`, startTime: 0, endTime: 100 });

describe('runs of the same image step', () => {
    beforeEach(() => cleanup());

    it('a crop step says what it did in words, not the name of the tool', () => {
        expect(describeChatTool(crop(1)).title).toBe('Cropped an image');
    });

    it('folds a run of finished crops, and keeps a failed one and other steps on their own line', () => {
        expect(groupSteps(['generate_image', 'crop_image', 'crop_image', 'crop_image', 'create_presentation'], ['done', 'done', 'done', 'done', 'done']))
            .toEqual([{ kind: 'one', index: 0 }, { kind: 'run', name: 'crop_image', indices: [1, 2, 3] }, { kind: 'one', index: 4 }]);
        expect(groupSteps(['crop_image', 'crop_image'], ['done', 'failed'])).toEqual([{ kind: 'one', index: 0 }, { kind: 'one', index: 1 }]);
        expect(groupSteps(['agent_search', 'agent_search'], ['done', 'done'])).toEqual([{ kind: 'one', index: 0 }, { kind: 'one', index: 1 }]);
    });

    it('the step list shows "Cropped 9 images" once, which opens to the nine crops', async () => {
        const user = userEvent.setup();
        const toolHistory = [
            { name: 'generate_image', args: { prompt: 'sheet' }, status: 'done', filename: 'sheet.png', startTime: 0, endTime: 1000 },
            ...Array.from({ length: 9 }, (_, i) => crop(i)),
            { name: 'create_presentation', args: { title: 'History' }, status: 'done', startTime: 0, endTime: 800 },
        ];
        render(<ChatActivity msg={{ toolHistory }} />);
        await user.click(screen.getByTestId('chat-activity-fold'));
        expect(screen.getByText('11 steps')).toBeInTheDocument();
        const run = screen.getByTestId('chat-activity-run');
        expect(within(run).getByText('Cropped 9 images')).toBeInTheDocument();
        expect(screen.getAllByTestId('chat-activity-row')).toHaveLength(2);
        await user.click(within(run).getByText('Cropped 9 images'));
        expect(within(run).getAllByTestId('chat-activity-row')).toHaveLength(9);
        expect(within(run).getByText('ai-4.webp')).toBeInTheDocument();
    });
});
