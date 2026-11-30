import { describe, expect, it } from 'vitest';
import { mailStartOf } from './coworkMailStart';

const BASE = { title: 'Client mail', prompt: 'Summarise it', agentId: '', steps: true, modelTier: 'fast', enabledApps: null };
const onMail = { startsOn: 'new_mail' as const };

describe('a brief about each new mail', () => {
    it('starts on a new Outlook mail, as fixed steps when no agent was named', () => {
        const out = mailStartOf({ ...BASE, spec: onMail, providers: ['gmail', 'msgraph'] });
        expect(out && 'payload' in out ? out.payload : null).toMatchObject({
            triggerKind: 'app_event', trigger: { provider: 'msgraph', event: 'mail.new', filter: {} }, setup: { steps: true }, repeatInterval: null,
        });
    });

    it('runs as the agent the brief named', () => {
        const out = mailStartOf({ ...BASE, steps: false, agentId: 'a1', spec: onMail, providers: ['gmail'] });
        expect(out && 'payload' in out ? out.payload : null).toMatchObject({ agentId: 'a1', trigger: { provider: 'gmail' }, modelTier: 'auto' });
        expect(out && 'payload' in out ? out.payload.setup : 'none').toBeUndefined();
    });

    it('says why it cannot: no mail app connected, or nothing that would answer the mail', () => {
        expect(mailStartOf({ ...BASE, spec: onMail, providers: [] })).toEqual({ gap: 'no_mail_app' });
        expect(mailStartOf({ ...BASE, steps: false, spec: onMail, providers: ['msgraph'] })).toEqual({ gap: 'no_runner' });
    });

    it('leaves any other brief alone', () => {
        expect(mailStartOf({ ...BASE, spec: { repeatInterval: 'daily' }, providers: ['msgraph'] })).toBeNull();
        expect(mailStartOf({ ...BASE, spec: null, providers: ['msgraph'] })).toBeNull();
    });
});
