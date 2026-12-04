/** DIFFERENTIAL lockstep: the plain step sentences against the web's toolSteps.ts. */

import { loadWebModule } from '@/shared/testing/webModule';

import { PLAIN_STEP_NAMES, plainStepTitle } from './plainSteps';

const web = loadWebModule<{ plainStepTitle: (n: string | null | undefined, t: null, running?: boolean) => string | null }>(
    'components/chat/MessageItem/toolSteps.ts',
);

describe('the plain step sentences match the web', () => {
    it.each([...PLAIN_STEP_NAMES, 'serper_search', '', undefined])('says %s the same, done and going on', (name) => {
        for (const running of [false, true]) {
            expect(plainStepTitle(name, null, running)).toBe(web.plainStepTitle(name, null, running));
        }
    });

    it('knows every tool the web has a plain sentence for', () => {
        const probe = (name: string) => web.plainStepTitle(name, null) !== null;
        const known = ['agent_search', 'read_url', 'browse_web', 'create_word_document', 'create_spreadsheet', 'create_presentation', 'create_document', 'generate_image', 'crop_image', 'memory_search', 'memory_remember'];
        expect(known.every(probe)).toBe(true);
        expect([...PLAIN_STEP_NAMES].sort()).toEqual([...known].sort());
    });

    it('translates through the translator it is given', () => {
        expect(plainStepTitle('crop_image', (key, fallback) => `${key}|${fallback}`, true)).toBe('chat_gallery.step_crop_doing|Cropping an image');
    });
});
