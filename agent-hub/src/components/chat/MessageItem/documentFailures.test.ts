// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { describeChatTool } from './chatToolCallDisplay';
import { documentFailureLine } from './documentFailures';

const failed = (name: string, extra = {}) => ({ name, args: { documentId: 'd1', slot: 'body' }, status: 'done', startTime: 1000, endTime: 1840, ...extra });
const TOO_LARGE = 'The document is too large to store. Its markup is 640 KB; the limit is 512 KB. Pictures are kept apart and do not count: shorten the markup.';

describe('a document that is too large to store', () => {
    it('shows one calm line instead of the text written for the model, live and after a reload', () => {
        expect(describeChatTool(failed('document_edit'), { result: { error: TOO_LARGE } })).toMatchObject({ status: 'failed', error: 'The document is too large to save' });
        const stored = failed('document_edit', { failed: true, resultPreview: JSON.stringify({ error: TOO_LARGE }).slice(0, 200) });
        expect(describeChatTool(stored, { result: null }).error).toBe('The document is too large to save');
    });
    it('a picture the AI may not use reads as such', () => {
        const error = 'Nothing was written. asset:img_0123456789abcdef: This image cannot be used here: it is not one of your own images.';
        expect(documentFailureLine(error, null)).toBe('A picture could not be used');
    });
    it('any other reason is left to the general rules', () => {
        expect(documentFailureLine('Document not found.', null)).toBeNull();
        expect(documentFailureLine('Nothing was written. The snippet does not match.', null)).toBeNull();
    });
});
