// @typecheck
/**
 * The style knobs a section newly carries (keys/sectionStyle/: part of the "box" group and the
 * "backdrop" group) and the bold section backgrounds `primary` / `contrast` (STYLE_KNOBS.background
 * valuesSince): what the canonicalizer keeps, which schema version they need, and what the
 * validator warns about. A stored section that sets none of them keeps its exact bytes.
 * Run: node --test appStudio/componentSpecs/keys/sectionStyle/sectionStyle.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const specs = require('../../../componentSpecs');
const { canonicalizeAppDefinition } = require('../../../canonicalize');
const { validateAppDefinition } = require('../../../validate');

const { SECTION_STYLE_KNOBS, SECTION_STYLE_DEFAULTS, STYLE_KNOBS, KEY_MARKS, SCHEMA_VERSION_BASE } = specs;
const LATE = ['marginTop', 'marginBottom', 'shadow', 'borderWidth', 'borderSides', 'borderColor', 'backgroundColor', 'backgroundImage', 'backgroundFit', 'backgroundOverlay'];

/**
 * @param {Record<string, unknown>} sectionStyle
 * @param {Array<Record<string, unknown>>} [children]
 * @param {Record<string, unknown>} [theme]
 */
function appWith(sectionStyle, children = [{ id: 'cmp_sec0001', type: 'heading', props: { text: 'Hello', level: 2 }, style: { span: 12 } }], theme = { primary: '#0F766E' }) {
    return {
        schemaVersion: 2,
        meta: { name: 'Sections' },
        theme,
        homeScreenId: 'scr_sec001',
        screens: [{ id: 'scr_sec001', name: 'Home', sections: [{ id: 'sec_sec001', style: sectionStyle, children }] }],
    };
}
const sectionOf = (def) => def.screens[0].sections[0];
const codes = (findings) => findings.map((f) => f.code);

test('every late section knob is a style knob, listed after the base and marked since 3', () => {
    assert.deepEqual(SECTION_STYLE_KNOBS.slice(0, 4), ['padding', 'gap', 'background', 'height']);
    assert.deepEqual(SECTION_STYLE_KNOBS.slice(4), LATE);
    for (const knob of LATE) {
        assert.ok(STYLE_KNOBS[knob], `${knob} is a style knob`);
        assert.equal(KEY_MARKS.sectionStyle[knob]?.since, 3, `${knob} is marked`);
        assert.ok(!Object.hasOwn(SECTION_STYLE_DEFAULTS, knob), `${knob} has no written default`);
    }
    assert.ok(!SECTION_STYLE_KNOBS.includes('opacity'), 'a section is not faded');
    assert.ok(!SECTION_STYLE_KNOBS.includes('hover'), 'a section does not react to the pointer');
    assert.deepEqual(STYLE_KNOBS.background.valuesSince, { primary: 3, contrast: 3 });
    assert.deepEqual(STYLE_KNOBS.background.values.slice(0, 5), ['none', 'surface', 'tint', 'panel', 'gradient'], 'the base values keep their order');
});

test('a section that sets none of them canonicalizes to the same bytes and the base version', () => {
    const { def } = canonicalizeAppDefinition(appWith({ padding: 4, gap: 3, background: 'gradient' }));
    assert.deepEqual(sectionOf(def).style, { padding: 4, gap: 3, background: 'gradient' });
    assert.equal(def.schemaVersion, SCHEMA_VERSION_BASE);
});

test('the bold backgrounds are kept, on a section and on a container, and need schema 3', () => {
    for (const background of ['primary', 'contrast']) {
        const { def } = canonicalizeAppDefinition(appWith({ padding: 6, gap: 3, background }));
        assert.equal(sectionOf(def).style.background, background);
        assert.equal(def.schemaVersion, 3, `${background} raises the version`);
        const errors = validateAppDefinition(def).errors;
        assert.deepEqual(codes(errors), []);
    }
    const { def } = canonicalizeAppDefinition(appWith(SECTION_STYLE_DEFAULTS, [{ id: 'cmp_sec0002', type: 'container', props: {}, style: { span: 12, background: 'primary' }, children: [] }]));
    assert.equal(sectionOf(def).children[0].style.background, 'primary');
    assert.equal(def.schemaVersion, 3);
});

test('the box and backdrop knobs are kept on a section, bad values dropped, and schema 3 recorded', () => {
    const { def, repairs } = canonicalizeAppDefinition(appWith({
        ...SECTION_STYLE_DEFAULTS,
        marginTop: 4, marginBottom: 20, shadow: 'md', borderWidth: 2, borderSides: 'top', borderColor: 'primary',
        backgroundColor: '#f5f5f4', backgroundImage: 'asset:pic_1', backgroundFit: 'tile', backgroundOverlay: 'dim',
        opacity: 50, hover: 'lift',
    }));
    assert.deepEqual(sectionOf(def).style, {
        ...SECTION_STYLE_DEFAULTS,
        marginTop: 4, marginBottom: 8, shadow: 'md', borderWidth: 2, borderSides: 'top', borderColor: 'primary',
        backgroundColor: '#f5f5f4', backgroundImage: 'asset:pic_1', backgroundFit: 'tile', backgroundOverlay: 'dim',
    });
    assert.ok(repairs.some((w) => w.code === 'style.unknown_key' && /opacity, hover/.test(w.message)), 'opacity and hover are not section knobs');
    assert.equal(def.schemaVersion, 3);

    const bad = canonicalizeAppDefinition(appWith({ ...SECTION_STYLE_DEFAULTS, backgroundImage: 'https://example.com/a.png', shadow: 'huge', borderColor: 'red' })).def;
    assert.deepEqual(sectionOf(bad).style, SECTION_STYLE_DEFAULTS, 'a web address, an unknown shadow and a colour name are dropped');
});

test('a section picture without a veil warns, with a veil or without components it does not', () => {
    const warn = (style, children) => codes(validateAppDefinition(canonicalizeAppDefinition(appWith({ ...SECTION_STYLE_DEFAULTS, ...style }, children)).def).warnings);
    assert.ok(warn({ backgroundImage: 'asset:pic_1' }).includes('style.image_without_overlay'));
    assert.ok(!warn({ backgroundImage: 'asset:pic_1', backgroundOverlay: 'dim' }).includes('style.image_without_overlay'));
    assert.ok(!warn({ backgroundImage: 'asset:pic_1' }, []).includes('style.image_without_overlay'));
});

test('a hex section fill warns when the theme text on it would be hard to read', () => {
    const findings = (fill, theme) => validateAppDefinition(canonicalizeAppDefinition(appWith({ ...SECTION_STYLE_DEFAULTS, backgroundColor: fill }, undefined, theme)).def).warnings
        .filter((w) => w.code === 'style.low_contrast');
    // Mid grey: dark text in the light theme and light text in the dark one both fall short.
    const grey = findings('#777777', { primary: '#0F766E' });
    assert.equal(grey.length, 1);
    assert.equal(grey[0].path, 'screens[0].sections[0].style.backgroundColor');
    // A light fill in a light-only app reads; the same fill in an app that also runs dark does not.
    assert.equal(findings('#f5f5f4', { primary: '#0F766E', appearance: 'light' }).length, 0);
    assert.equal(findings('#f5f5f4', { primary: '#0F766E' }).length, 1);
    assert.equal(findings('primary', { primary: '#0F766E' }).length, 0, 'a role is a wash over the theme surface');
});
