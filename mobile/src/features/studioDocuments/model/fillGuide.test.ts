import { translate } from '@/core/i18n';

import { guideText, guideTone } from './fillGuide';

const t = (key: string, fallback: string, params?: Record<string, string | number>) => translate(key, fallback, params);
const chat = { inProject: false, withAssistant: true };
const project = { inProject: true, withAssistant: false };

describe('fill guide', () => {
    it('says the one thing to do next, in the web’s words', () => {
        expect(guideText({ kind: 'missing', count: 1, waiting: 0 }, chat, t)).toBe('1 required field is still empty. Fill it in under “Still needed”, or tell the assistant in the chat.');
        expect(guideText({ kind: 'missing', count: 3, waiting: 2 }, project, t)).toBe(
            '3 required fields are still empty. 2 of them are asked of colleagues. Fill them in under “Still needed”, or ask a colleague at the field.',
        );
        expect(guideText({ kind: 'missing', count: 1, waiting: 1 }, project, t)).toContain('A colleague was asked for it.');
        expect(guideText({ kind: 'done' }, project, t)).toBe('Finished. Download it, or put it in a folder of the project.');
        expect(guideText({ kind: 'finish', checked: false }, chat, t)).toBe('Everything needed is filled in. You can finish it.');
    });

    it('takes its tone from what it says', () => {
        expect(guideTone({ kind: 'asked', count: 1 })).toBe('warning');
        expect(guideTone({ kind: 'finish', checked: true })).toBe('success');
        expect(guideTone({ kind: 'check' })).toBe('info');
    });
});
