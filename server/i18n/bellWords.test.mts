import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bellTexts, localeOfPerson } from './bellWords.mts';

const translate = async (locale: string, id: string, vars: Record<string, unknown> = {}) =>
    (locale === 'nl' && id === 'k.title' ? `Titel ${String(vars.name)}` : id);

test('a person with a language gets their own', async () => {
    const got = await bellTexts('u', { title: { id: 'k.title', vars: { name: 'A' } } }, { title: 'Title A' }, {
        getUser: async () => ({ preferredLocale: 'nl' }), instanceLocale: async () => 'en', translate,
    });
    assert.deepEqual(got, { title: 'Titel A', message: '' });
});

test('without an account language the instance language counts', async () => {
    assert.equal(await localeOfPerson('u', { getUser: async () => ({ preferredLocale: null }), instanceLocale: async () => 'nl' }), 'nl');
});

test('an id without words keeps the English sentence', async () => {
    const got = await bellTexts('u', { title: { id: 'k.missing' }, message: { id: 'k.also' } }, { title: 'T', message: 'M' }, {
        getUser: async () => ({ preferredLocale: 'nl' }), translate,
    });
    assert.deepEqual(got, { title: 'T', message: 'M' });
});
