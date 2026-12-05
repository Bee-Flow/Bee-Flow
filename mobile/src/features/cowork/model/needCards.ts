/** The card kinds of "Needs you" a task status reads (the web's coworkNeedsModel.ts), and which of them block a task. */

/** The web's card kinds (coworkNeedsModel.ts NeedCardKind). */
export type NeedCardKind = 'check' | 'first_test' | 'fix' | 'setup' | 'repair' | 'change' | 'sign_in' | 'send' | 'review' | 'hand_off' | 'invitation';

/** Which status a card gives its task: a problem (Failed) or a question (Needs you). */
export const BLOCKS: Readonly<Record<NeedCardKind, 'failed' | 'needs'>> = {
    fix: 'failed', repair: 'failed', sign_in: 'failed',
    change: 'needs', check: 'needs', first_test: 'needs', setup: 'needs', send: 'needs', review: 'needs', hand_off: 'needs', invitation: 'needs',
};

/** What a status reads of a card. */
export interface NeedCardData {
    itemId: string;
    kind: NeedCardKind;
    connection?: { canResume: boolean } | null;
}
