const { test } = require('node:test');
const assert = require('node:assert/strict');
const { updateHelp } = require('./update-nl-automation-parallel-2026-12');
const { NL_TRANSLATIONS } = require('../boot/bootMigrations');

test('the Dutch Parallel hint covers both joins and preserves workspace edits', () => {
    const key = 'automations.node.parallel.help';
    const old = 'Voert meerdere takken tegelijk uit en gaat verder zodra ze allemaal klaar zijn.';
    const help = updateHelp({})[key];
    assert.match(help, /HTTP-antwoord/);
    assert.deepEqual(updateHelp({ [key]: old, other: 'x' }), { [key]: help, other: 'x' });
    for (const text of [help, 'Eigen tekst']) assert.equal(updateHelp({ [key]: text })[key], text);
    const rename = NL_TRANSLATIONS.indexOf('rename-routine-i18n-2026-10');
    assert.ok(rename >= 0 && NL_TRANSLATIONS.indexOf('update-nl-automation-parallel-2026-12') > rename);
});
