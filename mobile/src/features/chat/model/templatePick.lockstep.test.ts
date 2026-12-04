/**
 * DIFFERENTIAL lockstep: the template marker a person's bubble leaves out,
 * against the web's own withoutTemplatePick on the same messages.
 */

import { loadWebModule } from '@/shared/testing/webModule';

import { withoutTemplatePick } from './templatePick';

const web = loadWebModule<{ withoutTemplatePick: (text: string) => string }>('components/chat/templatePick.ts');

const MESSAGES = [
    'Fill in the template “Offer” with me.\n\n[template:abc-123]',
    'Fill in the template with me.\n\n[template:abc-123]\n',
    '[template:abc]',
    'No marker at all',
    'A [template:inline] mention in the middle',
    'Two lines\nof words\n\n[template:x] and more]',
    'Words\n[template:x',
    '',
];

describe('withoutTemplatePick matches the web', () => {
    it.each(MESSAGES)('on %j', (text) => {
        expect(withoutTemplatePick(text)).toBe(web.withoutTemplatePick(text));
    });

    it('leaves the sentence the person typed', () => {
        expect(withoutTemplatePick('Fill in the template with me.\n\n[template:abc-123]')).toBe('Fill in the template with me.');
    });
});
