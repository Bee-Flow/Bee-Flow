// @typecheck strict
// Previous bundled Dutch only. Preserve local edits, including legal notices.
const wording = require('./data/privacy-compliance-2026-12-nl.json');

/** @param {Record<string, string>} translations */
function applyNl(translations) {
    for (const [key, { was, now }] of Object.entries(wording)) {
        if (!Object.hasOwn(translations, key) || was.includes(translations[key])) translations[key] = now;
    }
    return translations;
}

async function up() {
    await require('../stores/languageStore').mutateGUITranslations('nl', applyNl);
}

module.exports = { up, applyNl };
