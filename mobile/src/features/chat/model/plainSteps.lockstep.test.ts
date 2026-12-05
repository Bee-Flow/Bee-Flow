/** The plain step sentences, through the phone's re-export of the web's toolSteps.ts. */

import { loadWebModule } from '@/shared/testing/webModule';

import { plainStepTitle } from './plainSteps';

const web = loadWebModule<{ plainStepTitle: (n: string | null | undefined, t: null, running?: boolean) => string | null }>(
    'components/chat/MessageItem/toolSteps.ts',
);

const NAMES = ['agent_search', 'read_url', 'web_screenshot', 'browse_web', 'create_word_document', 'create_spreadsheet', 'create_presentation',
    'create_document', 'generate_image', 'crop_image', 'memory_search', 'memory_remember'];

describe('the plain step sentences match the web', () => {
    it.each([...NAMES, 'serper_search', '', undefined])('says %s the same, done and going on', (name) => {
        for (const running of [false, true]) {
            expect(plainStepTitle(name, null, running)).toBe(web.plainStepTitle(name, null, running));
        }
    });

    it('has a sentence for every tool listed', () => {
        expect(NAMES.every((name) => plainStepTitle(name, null) !== null)).toBe(true);
    });

    it('translates through the translator it is given', () => {
        expect(plainStepTitle('crop_image', (key, fallback) => `${key}|${fallback}`, true)).toBe('chat_gallery.step_crop_doing|Cropping an image');
    });
});
