/**
 * The "Create" rows of the ＋ sheet that start a request in the message box
 * (the web's composerTools.ts createRowsOf): a document, a spreadsheet or a
 * presentation. Bee asks nothing first; the words end where the person goes
 * on typing. Pinned by composerSeeds.lockstep.test.ts.
 */

export type SeedId = 'document' | 'spreadsheet' | 'presentation';

export interface Seed {
    id: SeedId;
    icon: 'FileText' | 'FileSpreadsheet' | 'Presentation';
    labelKey: string;
    labelEn: string;
    seedKey: string;
    seed: string;
}

export const SEEDS: readonly Seed[] = [
    { id: 'document', icon: 'FileText', labelKey: 'chat_state.create_document', labelEn: 'Document', seedKey: 'chat_state.seed_document', seed: 'Write a document about ' },
    { id: 'spreadsheet', icon: 'FileSpreadsheet', labelKey: 'chat_state.create_spreadsheet', labelEn: 'Spreadsheet', seedKey: 'chat_state.seed_spreadsheet', seed: 'Make a spreadsheet of ' },
    { id: 'presentation', icon: 'Presentation', labelKey: 'chat_state.create_presentation', labelEn: 'Presentation', seedKey: 'chat_state.seed_presentation', seed: 'Make a presentation about ' },
];

/** The message box after a seed: the seed leads, and what was typed already follows it. */
export function seeded(current: string, seed: string): string {
    const typed = current.trim();
    return typed ? `${seed}${typed}` : seed;
}
