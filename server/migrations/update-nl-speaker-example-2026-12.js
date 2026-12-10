// @typecheck strict
/** Refresh the bundled Dutch speaker example on existing installations. */
const { createHash } = require('node:crypto');
const { NL_TRANSLATIONS } = require('./add-nl-hardcoded-pages-shell-2026-10-translations');

const KEY = 'meeting_notes.speaker_autodetect_ph';
// Fingerprint of the previous bundled text. Customised translations keep their value.
const PREVIOUS = 'c27171d5d9753f7172a57ef1a50084165c5bcdc49cb6fbaadcdf83f3da010e68';

/** @param {Record<string, string>} translations */
function applyNl(translations) {
    const value = translations[KEY];
    if (!value || createHash('sha256').update(value).digest('hex') !== PREVIOUS) return translations;
    return { ...translations, [KEY]: NL_TRANSLATIONS[KEY] };
}

async function up() {
    const { mutateGUITranslations } = require('../stores/languageStore');
    await mutateGUITranslations('nl', applyNl);
}

module.exports = { up, applyNl };
