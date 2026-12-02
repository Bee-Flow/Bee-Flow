'use strict';
/**
 * core/documents/ooxml/pptx/theme.mts: the colour and font scheme, colour references through
 * the colour map (with lumMod / lumOff), theme font references, and themeCoverage: about 0 for
 * a deck made by the product's own builder (direct formatting), high for a placeholder deck.
 *
 * Run: cd server && node --test core/documents/ooxml/pptx/theme.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openPackage } = require('../package.mts');
const { readTheme, resolveColor, resolveFace, themeCoverage, themeLine } = require('./theme.mts');
const { readDeck } = require('./deck.mts');
const P = require('../../../../testUtils/ooxmlPptxFixtures');

test('the scheme colours and fonts of the theme part', async () => {
    const pkg = await openPackage(await P.layoutDeck());
    const theme = readTheme(pkg, 'ppt/theme/theme1.xml');
    assert.equal(theme.name, 'Fixture');
    assert.equal(theme.colors.dk1, '000000');
    assert.equal(theme.colors.accent1, '4472C4');
    assert.deepEqual([theme.major, theme.minor], ['Calibri Light', 'Calibri']);
    assert.match(themeLine(theme), /^theme "Fixture" fonts Calibri Light\/Calibri; dk1#000000 /);
    assert.deepEqual(readTheme(pkg, 'ppt/theme/none.xml').colors, {});
});

test('colours resolve through the colour map and the scheme, with luminance changes', () => {
    const theme = { colors: { dk1: '000000', lt1: 'FFFFFF', accent1: '4472C4' }, name: 'x', major: 'A', minor: 'B' };
    const clrMap = { tx1: 'lt1', bg1: 'dk1' };
    assert.equal(resolveColor({ scheme: 'tx1' }, theme, clrMap), '#FFFFFF');
    assert.equal(resolveColor({ scheme: 'tx1' }, theme, {}), '#000000');
    assert.equal(resolveColor({ hex: 'A1B2C3' }, theme, clrMap), '#A1B2C3');
    assert.equal(resolveColor({ scheme: 'accent1', lumMod: 0.5 }, theme, {}), '#203864');
    assert.equal(resolveColor({ scheme: 'dk1', lumMod: 0.75, lumOff: 0.25 }, theme, {}), '#404040');
    assert.equal(resolveColor({ scheme: 'phClr' }, theme, {}), undefined);
});

test('theme font references resolve to the major and minor font', () => {
    const theme = { colors: {}, name: undefined, major: 'Heading', minor: 'Body' };
    assert.deepEqual(resolveFace('+mj-lt', theme), { face: 'Heading', themed: true });
    assert.deepEqual(resolveFace('+mn-lt', theme), { face: 'Body', themed: true });
    assert.deepEqual(resolveFace(undefined, theme), { face: 'Body', themed: true });
    assert.deepEqual(resolveFace('Arial', theme), { face: 'Arial', themed: false });
});

test('themeCoverage: about 0 for the product builder deck, high for a deck that inherits from its master', async () => {
    const product = readDeck(await openPackage(await P.productDeck()));
    assert.equal(product.coverage.all, 0);
    assert.ok(product.coverage.samples > 5);
    const ten = readDeck(await openPackage(await P.tenSlideDeck()));
    assert.equal(ten.coverage.all, 1);
    const mixed = readDeck(await openPackage(await P.layoutDeck()));
    assert.ok(mixed.coverage.all > 0.3 && mixed.coverage.all < 0.8, String(mixed.coverage.all));
});

test('themeCoverage counts fonts over runs and colours over runs and fills', () => {
    const c = themeCoverage([
        { kind: 'run', fontThemed: true, colorThemed: false },
        { kind: 'run', fontThemed: false, colorThemed: false },
        { kind: 'fill', colorThemed: true },
    ]);
    assert.deepEqual(c, { fonts: 0.5, colors: 0.333, all: 0.4, samples: 3 });
    assert.deepEqual(themeCoverage([]), { fonts: 0, colors: 0, all: 0, samples: 0 });
});
