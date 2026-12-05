/**
 * TEXTUAL lockstep: the Create rows' keys and English against the web's
 * composerTools.ts, so a reworded seed on the web fails here.
 */

import { webSourceText } from '@/shared/testing/webModule';

import { SEEDS, seeded } from './composerSeeds';

const WEB = webSourceText('components/chat/InputArea/composerTools.ts');

describe('the Create rows match the web', () => {
    it.each(SEEDS)('$id: label and seed sentence', (seed) => {
        expect(WEB).toContain(`t('${seed.labelKey}', '${seed.labelEn}')`);
        expect(WEB).toContain(`t('${seed.seedKey}', '${seed.seed}')`);
    });
});

describe('seeded', () => {
    it('starts the request and keeps what was typed after it', () => {
        expect(seeded('', 'Write a document about ')).toBe('Write a document about ');
        expect(seeded('  our launch ', 'Write a document about ')).toBe('Write a document about our launch');
    });
});
