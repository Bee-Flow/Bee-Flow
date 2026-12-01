import { beforeEach, describe, expect, it } from 'vitest';
import { setCurrentUser } from './scopedStorage';
import { forgetEveryUnsentQuestion, forgetUnsentQuestion, peekUnsentQuestion, rememberUnsentQuestion } from './unsentQuestion';

beforeEach(() => {
    sessionStorage.clear();
    setCurrentUser('u1');
});

describe('unsentQuestion', () => {
    it('leaves nothing behind in the tab after signing out', () => {
        rememberUnsentQuestion('question');
        forgetEveryUnsentQuestion();
        expect(peekUnsentQuestion()).toBe('');
    });

    it('hands back the question of a turn that was never answered', () => {
        rememberUnsentQuestion('What is the notice period for Anna Jansen?');
        expect(peekUnsentQuestion()).toBe('What is the notice period for Anna Jansen?');
        expect(peekUnsentQuestion()).toBe('What is the notice period for Anna Jansen?');
    });

    it('lets go of it once the turn is answered or stopped', () => {
        rememberUnsentQuestion('question');
        forgetUnsentQuestion();
        expect(peekUnsentQuestion()).toBe('');
    });

    it('keeps one account from reading what another left in the same tab', () => {
        rememberUnsentQuestion('private question');
        setCurrentUser('u2');
        expect(peekUnsentQuestion()).toBe('');
    });

    it('stores nothing without a signed-in user or without text', () => {
        rememberUnsentQuestion('   ');
        expect(peekUnsentQuestion()).toBe('');
        setCurrentUser(null);
        rememberUnsentQuestion('text');
        setCurrentUser('u1');
        expect(peekUnsentQuestion()).toBe('');
    });
});
