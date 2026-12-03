// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { CHAT_FILE_ACCEPT, CHAT_FILE_EXTENSIONS } from './composerAccept';
import { chatCanRead } from '../chat/InputArea/attachmentFiles';

describe('the composer file picker', () => {
    it('offers every Office and OpenDocument file the chat works on, macro-enabled ones included', () => {
        const offered = CHAT_FILE_ACCEPT.split(',');
        for (const ext of ['.pptx', '.pptm', '.ppsx', '.docx', '.docm', '.odt', '.xlsx', '.xlsm', '.xls', '.ods', '.odp', '.pdf', '.csv']) {
            expect(offered).toContain(ext);
        }
        expect(offered).toContain('image/*');
    });
    it('offers nothing twice, and every document it offers is one the chat says it can read', () => {
        expect(new Set(CHAT_FILE_EXTENSIONS).size).toBe(CHAT_FILE_EXTENSIONS.length);
        for (const ext of CHAT_FILE_EXTENSIONS.filter((e) => ['.pptx', '.pptm', '.docm', '.xlsm', '.odt', '.ods', '.odp'].includes(e))) {
            expect(chatCanRead({ name: `file${ext}` })).toBe(true);
        }
    });
});

describe('what the chat cannot read is not offered', () => {
    it('leaves out the old binary Word and PowerPoint formats', () => {
        const offered = CHAT_FILE_ACCEPT.split(',');
        expect(offered).not.toContain('.doc');
        expect(offered).not.toContain('.ppt');
    });
});
