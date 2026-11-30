/**
 * TEXTUAL lockstep: the error headings against the web's own chain in
 * ChatErrorCard.tsx (accountTitle) — the same keys and English in the same
 * order, and the same words tested — plus a run over the sentences the server sends.
 */

import fs from 'node:fs';

import { AGENT_HUB_SRC } from '@/shared/testing/webModule';

import { ERROR_TITLES, errorKindOf, LIMIT_WORDS } from './errorKind';

const SRC = fs.readFileSync(`${AGENT_HUB_SRC}/components/chat/MessageItem/ChatErrorCard.tsx`, 'utf8');
// The web titles only an account problem (a limit, a subscription state); any
// other failure gets its "could not answer" card. The phone's last heading is that one.
const chain = SRC.slice(SRC.indexOf('function accountTitle'), SRC.indexOf('/** A model tier'));
const ACCOUNT = ERROR_TITLES.filter((t) => t.key !== 'chat.msg.err_generic');

describe('the error headings match the web', () => {
    it('in keys, English and order', () => {
        const web = [...chain.matchAll(/\{ key: '([^']+)', en: '([^']+)' \}/g)].map((m) => ({ key: m[1], en: m[2] }));
        expect(web.length).toBeGreaterThan(3);
        expect(ACCOUNT.map(({ key, en }) => ({ key, en }))).toEqual(web);
    });

    it("renders each under this app's own name for the web's key", () => {
        for (const title of ERROR_TITLES) expect(title.i18nKey).toBe(title.key.replace('chat.msg.', 'mobile.chat.'));
    });

    it('in the words each heading tests, in order', () => {
        const web = [...chain.matchAll(/text\.includes\('([^']+)'\)/g)].map((m) => m[1]);
        expect(ACCOUNT.flatMap((t) => t.all)).toEqual(web);
    });

    it('in the words that make it a limit', () => {
        const line = SRC.slice(SRC.indexOf('const ACCOUNT_WORDS = ['));
        const web = [...line.slice(0, line.indexOf('];')).matchAll(/'([^']+)'/g)].map((m) => m[1]);
        expect([...LIMIT_WORDS]).toEqual(web);
    });

    it.each([
        ['Your subscription is suspended.', 'chat.msg.err_sub_suspended', true],
        ['Monthly message limit reached (500).', 'chat.msg.err_message_limit', true],
        ['Your monthly Chat message limit is reached', 'chat.msg.err_message_limit', true],
        ['Chat error: 400 {"type":"invalid_request_error"}', 'chat.msg.err_generic', false],
        ['You hit the rate limit', 'chat.msg.err_sub_limit', true],
        ['The connection to the server was lost.', 'chat.msg.err_generic', false],
    ])('%s', (text, key, limit) => {
        expect(errorKindOf(text)).toMatchObject({ key, limit });
    });
});
