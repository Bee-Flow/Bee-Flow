/** One regex rule of the server-wide pattern library. */
export interface RegexRule {
    id: string;
    name: string;
    pattern: string;
}

/** A named group of rules that an organisation can bind. */
export interface RuleCollection {
    id: string;
    name: string;
    ruleIds: string[];
}

/** The library as the hub holds it; every edit here only stages, Save persists. */
export interface PatternLibraryProps {
    rules: RegexRule[];
    setRules: (rules: RegexRule[]) => void;
    collections: RuleCollection[];
    setCollections: (collections: RuleCollection[]) => void;
}

/** A panel of the library (Rules, Collections): a bordered card. */
export const PANEL = 'rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4';
/** The panel's heading: a 16 px section heading. */
export const PANEL_TITLE = 'm-0 mb-3 text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]';
/** An empty list inside a panel: a quiet line in a dashed outline (the kit's EmptyState is page-sized). */
export const EMPTY_NOTE = 'm-0 rounded-[var(--ui-radius-lg)] border border-dashed border-[var(--ui-border-strong)] py-8 text-center text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-subtle)]';
