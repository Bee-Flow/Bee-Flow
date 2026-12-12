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

const EN_FIRST = async () => [{ code: 'en', isDefault: true }, { code: 'nl' }];

test('without an account language the organisation default counts before the instance list, as on screen', async () => {
    const got = await bellTexts('u', { title: { id: 'k.title', vars: { name: 'A' } } }, { title: 'Title A' }, {
        getUser: async () => ({ preferredLocale: null }), orgDefaultLocale: async () => 'nl', availableLocales: EN_FIRST, translate,
    });
    assert.deepEqual(got, { title: 'Titel A', message: '' });
});

test('without an account language or an organisation default, the default of the instance list counts, else English', async () => {
    const none = async () => ({ preferredLocale: null });
    assert.equal(await localeOfPerson('u', { getUser: none, orgDefaultLocale: async () => null, availableLocales: async () => [{ code: 'en' }, { code: 'nl', isDefault: true }] }), 'nl');
    assert.equal(await localeOfPerson('u', { getUser: none, orgDefaultLocale: async () => null, availableLocales: EN_FIRST }), 'en');
    assert.equal(await localeOfPerson('u', { getUser: none, orgDefaultLocale: async () => { throw new Error('down'); }, availableLocales: async () => { throw new Error('down'); } }), 'en');
});

test('an id without words keeps the English sentence', async () => {
    const got = await bellTexts('u', { title: { id: 'k.missing' }, message: { id: 'k.also' } }, { title: 'T', message: 'M' }, {
        getUser: async () => ({ preferredLocale: 'nl' }), translate,
    });
    assert.deepEqual(got, { title: 'T', message: 'M' });
});
