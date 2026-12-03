/**
 * The name of a PDF made from a file of the chat: the file's own name with a short suffix in the person's language,
 * the same at every delivery, so the deliveries are versions 1, 2, 3 of ONE file and never invented titles.
 *
 *   deliveryName('Offerte-groepenkast.pdf', 'nl')   'Offerte-groepenkast (nieuwe opmaak)'
 *   languageOfText(text)                            'nl' or 'en': which of the two the text's common words say
 */

const SUFFIX: Readonly<Record<string, string>> = Object.freeze({
    nl: 'nieuwe opmaak', en: 'new layout', de: 'neues Layout', fr: 'nouvelle mise en page', es: 'nuevo diseño', it: 'nuovo layout',
});

/** The file's name without its extension, with the suffix of the language (English when it has none). */
export function deliveryName(sourceName: string, language: string): string {
    const base = sourceName.split('/').pop() ?? sourceName;
    const dot = base.lastIndexOf('.');
    const stem = (dot > 0 ? base.slice(0, dot) : base).trim() || 'document';
    return `${stem} (${SUFFIX[language.slice(0, 2).toLowerCase()] ?? SUFFIX.en})`;
}

const DUTCH = new Set(['de', 'het', 'een', 'van', 'en', 'voor', 'met', 'op', 'wij', 'niet', 'bij', 'uw', 'u', 'is', 'zijn', 'te', 'aan']);
const ENGLISH = new Set(['the', 'and', 'of', 'for', 'with', 'on', 'we', 'not', 'at', 'your', 'you', 'is', 'are', 'to', 'by']);

/** 'nl' when Dutch common words outnumber English ones, else 'en'. */
export function languageOfText(text: string): string {
    let nl = 0;
    let en = 0;
    let word = '';
    const count = () => {
        if (DUTCH.has(word)) nl += 1;
        if (ENGLISH.has(word)) en += 1;
        word = '';
    };
    for (const ch of text.toLowerCase()) {
        if (ch >= 'a' && ch <= 'z') word += ch;
        else count();
    }
    count();
    return nl > en ? 'nl' : 'en';
}
