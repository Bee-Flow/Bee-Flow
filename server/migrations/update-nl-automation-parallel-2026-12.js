// @typecheck strict
// The original Parallel help only described the default join. Preserve any administrator's own wording.
const key = 'automations.node.parallel.help';
const shipped = 'Voert meerdere takken tegelijk uit en gaat verder zodra ze allemaal klaar zijn.';
const current = 'Start takken tegelijk. Wacht tot alle takken klaar zijn of ga verder met het eerste geaccepteerde HTTP-antwoord.';

/** @param {Record<string, string>} translations */
function updateHelp(translations) {
    if (!translations[key] || translations[key] === shipped) translations[key] = current;
    return translations;
}

async function up() {
    await require('../stores/languageStore').mutateGUITranslations('nl', updateHelp);
}

module.exports = { up, updateHelp };
