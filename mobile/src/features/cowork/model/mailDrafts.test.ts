/** Which tasks have drafts, and which draft links open. */

import { draftLink, isMailTask } from './mailDrafts';

describe('mail drafts', () => {
    it('only a task that starts on a mail has drafts', () => {
        expect(isMailTask({ triggerKind: 'app_event', trigger: { provider: 'msgraph', event: 'mail.new' } })).toBe(true);
        expect(isMailTask({ triggerKind: 'app_event', trigger: null })).toBe(false);
        expect(isMailTask({ triggerKind: 'schedule', trigger: null })).toBe(false);
    });

    it('opens only an https link to a draft still in Drafts', () => {
        expect(draftLink({ status: 'waiting', webLink: 'https://outlook.example/d' })).toBe('https://outlook.example/d');
        expect(draftLink({ status: 'waiting', webLink: 'javascript:alert(1)' })).toBeNull();
        expect(draftLink({ status: 'sent_edited', webLink: 'https://outlook.example/d' })).toBeNull();
    });
});
