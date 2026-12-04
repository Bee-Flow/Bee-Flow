// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { cardFileNames, withoutFileLinks } from './fileLinks';

/** A link to a file of the chat in an answer led nowhere (the user test: "Geschiedenis-van-AI.pptx" underlined, dead). */
describe('links to a file of the conversation are drawn as their text', () => {
    const names = cardFileNames([
        { files: [{ name: 'Geschiedenis-van-AI.pptx' }] },
        { files: [{ name: 'Offerte (nieuwe opmaak).pdf', officeOf: { name: 'Brief.docx' } }] },
        { files: undefined },
    ]);

    it('collects the names of every card, lower case', () => {
        expect([...names].sort()).toEqual(['brief.docx', 'geschiedenis-van-ai.pptx', 'offerte (nieuwe opmaak).pdf']);
    });

    it('by its text or by its target, with or without marks around the text', () => {
        expect(withoutFileLinks('Hier is [Geschiedenis-van-AI.pptx](Geschiedenis-van-AI.pptx).', names)).toBe('Hier is Geschiedenis-van-AI.pptx.');
        expect(withoutFileLinks('Zie [de presentatie](/api/files/Geschiedenis-van-AI.pptx#p2)', names)).toBe('Zie de presentatie');
        expect(withoutFileLinks('Zie [de brief](sandbox:/mnt/data/Brief.docx?dl=1)', names)).toBe('Zie de brief');
        expect(withoutFileLinks('Zie [**brief.DOCX**](#).', names)).toBe('Zie **brief.DOCX**.');
    });

    it('leaves out a line that is only a link to such a file: its card stands under the answer', () => {
        expect(withoutFileLinks('Klaar.\n\n[Brief.docx](https://x/api/storage/file/Brief.docx)\n\nNog iets?', names)).toBe('Klaar.\n\n\nNog iets?');
        expect(withoutFileLinks('- **[Geschiedenis-van-AI.pptx](Geschiedenis-van-AI.pptx)**', names)).toBe('');
        expect(withoutFileLinks('[Brief.docx](Brief.docx) is klaar.', names)).toBe('Brief.docx is klaar.');
    });

    it('keeps other links, pictures and code as they are', () => {
        const text = 'Lees [de site](https://example.com) en ![logo](Brief.docx)\n```\n[Brief.docx](Brief.docx)\n```';
        expect(withoutFileLinks(text, names)).toBe(text);
        expect(withoutFileLinks('[Brief.docx](Brief.docx)', new Set())).toBe('[Brief.docx](Brief.docx)');
    });
});
