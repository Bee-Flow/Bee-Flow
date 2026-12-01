// @vitest-environment node
// The folded row's one line of a notification, without Markdown.
import { describe, expect, it } from 'vitest';
import { plainPreview } from './notificationText';

describe('plainPreview', () => {
    it.each([
        ['- [ ] **Prepare the access.** Ask Sam.', 'Prepare the access. Ask Sam.'],
        ['# Your week\n\nFour meetings.', 'Your week'],
        ['\n\n> See [the notes](https://example.com/x) first', 'See the notes first'],
        ['**Bold** start', 'Bold start'],
        ['Plain words, 3 - 2 = 1 [not a link]', 'Plain words, 3 - 2 = 1 [not a link]'],
        ['', ''],
    ])('%j', (message, shown) => expect(plainPreview(message)).toBe(shown));

    it('a message that is missing has no line', () => expect(plainPreview(null)).toBe(''));
});
