import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sentenceCaseTitle } from './titleCase.mts';

test('a Title Case title becomes sentence case', () => {
    assert.equal(sentenceCaseTitle('Jaarrekening Klaar E-mail'), 'Jaarrekening klaar e-mail');
    assert.equal(sentenceCaseTitle('Notulen Opmaak Wijzigen'), 'Notulen opmaak wijzigen');
    assert.equal(sentenceCaseTitle('Betaaldatum Aanpassen'), 'Betaaldatum aanpassen');
});

test('a title that is already sentence case is left alone', () => {
    assert.equal(sentenceCaseTitle('Titelslide aanpassen'), 'Titelslide aanpassen');
    assert.equal(sentenceCaseTitle('Btw-tarief toevoegen'), 'Btw-tarief toevoegen');
    assert.equal(sentenceCaseTitle('Offerte'), 'Offerte');
});

test('acronyms, numbers and inner capitals keep their capitals', () => {
    assert.equal(sentenceCaseTitle('Verschil BTW Omzet'), 'Verschil BTW omzet');
    assert.equal(sentenceCaseTitle('Controle Q3 Cijfers'), 'Controle Q3 cijfers');
    assert.equal(sentenceCaseTitle('Controle McDonalds Cijfers'), 'Controle McDonalds cijfers');
});

test('a name the person wrote with a capital stays capitalised', () => {
    assert.equal(
        sentenceCaseTitle('Offerte Voltaris Installatietechniek', 'Maak een offerte voor Voltaris Installatietechniek'),
        'Offerte Voltaris Installatietechniek',
    );
    assert.equal(sentenceCaseTitle('Offerte Voltaris Installatietechniek', 'Maak een offerte. Voltaris wil het'), 'Offerte voltaris installatietechniek');
});
test('the placeholder stays as it is', () => { assert.equal(sentenceCaseTitle('New Chat'), 'New Chat'); });
