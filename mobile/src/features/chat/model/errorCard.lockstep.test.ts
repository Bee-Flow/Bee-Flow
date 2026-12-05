/**
 * TEXTUAL lockstep: the error card's keys and its decision order against the
 * web's ChatErrorCard.tsx.
 */

import fs from 'node:fs';

import { AGENT_HUB_SRC } from '@/shared/testing/webModule';

const SRC = fs.readFileSync(`${AGENT_HUB_SRC}/components/chat/MessageItem/ChatErrorCard.tsx`, 'utf8');
const CARD = fs.readFileSync(`${__dirname}/../components/message/ErrorCard.tsx`, 'utf8');
const MODEL = fs.readFileSync(`${__dirname}/errorCard.ts`, 'utf8');

describe('the error card matches the web', () => {
    it.each([
        ['trust_ui.chat_error.title', 'Bee could not answer'],
        ['trust_ui.chat_error.service_body', 'Something went wrong on our side while Bee was answering. This is not caused by your question.'],
        ['trust_ui.chat_error.after_actions_body', 'The steps above were carried out. Bee stopped before it could finish.'],
        ['trust_ui.chat_error.try_again', 'Try again'],
        ['trust_ui.chat_error.report', 'Report to my administrator'],
        ['trust_ui.chat_error.details', 'Details'],
        ['chat.msg.stopped_after_actions', 'Stopped after 1 action'],
        ['chat.msg.stopped_after_actions', 'Stopped after {count} actions'],
    ])('says %s the same way', (key, en) => {
        expect(SRC).toContain(`'${key}'`);
        expect(SRC).toContain(`'${en}'`);
        expect(CARD).toContain(`'${key}'`);
        expect(CARD).toContain(`'${en}'`);
    });

    it('decides in the same order: after actions, then account, else service', () => {
        const web = SRC.slice(SRC.indexOf('function chatErrorKind'), SRC.indexOf('/**\n * The title of an account'));
        expect(web.indexOf("'afterActions'")).toBeLessThan(web.indexOf("'account'"));
        expect(web.indexOf("'account'")).toBeLessThan(web.indexOf("'service'"));
        const own = MODEL.slice(MODEL.indexOf('export function errorCardKind'));
        expect(own.indexOf("'afterActions'")).toBeLessThan(own.indexOf("'account'"));
        expect(own.indexOf("'account'")).toBeLessThan(own.indexOf("'service'"));
    });

    it('offers a retry only for a service fault', () => {
        expect(SRC).toContain("kind === 'service' && p.onRetry");
        expect(CARD).toContain("kind === 'service' && onRetry");
    });
});
