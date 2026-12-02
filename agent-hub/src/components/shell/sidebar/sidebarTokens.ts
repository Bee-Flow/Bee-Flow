import scopedStorage from '@/utils/scopedStorage';

/* ─── Design tokens ─── */
// The sidebar draws on the redesign tokens (src/ui/tokens.css): rounded 34 px rows at 14 px, the selected
// one a fill and nothing else (GUI review 2026-11-30: no bar, no bold, no lines between the parts).
export const ROW = 'w-full flex items-center gap-2.5 px-2.5 h-[34px] pointer-coarse:h-10 rounded-[var(--ui-radius-md)] transition-colors duration-[var(--ui-motion-fast)] text-left relative focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ui-focus)]';
export const ROW_ACTIVE = 'bg-[var(--ui-bg-selected)]';
/** A row under the pointer: a veil of the ink, so it shows on the menu's tone and on a white page alike. */
export const ROW_IDLE = 'hover:bg-[var(--ui-bg-hover)]';
/** An icon of the rail (the shut menu). */
export const RAIL_ITEM = 'group grid size-10 shrink-0 place-items-center rounded-[var(--ui-radius-md)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ui-focus)]';
export const RAIL_ITEM_ACTIVE = 'bg-[var(--ui-bg-selected)] text-[var(--ui-text)]';
export const RAIL_ITEM_IDLE = 'text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)]';
const SECTION_HDR = 'flex items-center justify-between px-3 h-9 cursor-pointer select-none';
// A quiet label over a group of rows, in sentence case.
export const SECTION_LBL = 'text-[length:var(--ui-text-xs)] font-medium text-[var(--ui-text-subtle)]';
export const CONV_ROW = 'w-full h-8 pointer-coarse:h-10 flex items-center px-2.5 rounded-[var(--ui-radius-md)] text-left relative cursor-pointer gap-1.5 transition-colors duration-[var(--ui-motion-fast)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ui-focus)]';
export const ICON_ACTIVE = 'text-[var(--accent-primary)]';
export const ICON_IDLE = 'text-[var(--text-tertiary)]';
const TEXT_ACTIVE = 'font-medium text-[var(--text-primary)]';
const TEXT_IDLE = 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors';

/* How long a Studio section's item list stays fresh. Short, because the things
   that invalidate it (rename, create, delete) all happen inside Studio — the
   one place you never navigate away from before reaching for this menu. */
export const SECTION_TTL_MS = 60_000;

/* ─── Scoped-storage helpers for sidebar collapse state (per-user).

   Section keys ('agents', 'chats', 'projects'; since the one-shell redesign
   'pinned' and 'recent') are part of the browser-state
   contract: the storageMigrations v1 pass moves their pre-scoping bare forms
   into the user scope, so a saved collapse choice survives the upgrade. If a
   redesign ever gives a group a new meaning, give it a NEW key and retire
   the old one via a new storageMigrations version step ("new meaning = new
   name") — reusing the old slot would let a stored '0' from the previous
   era silently start the new group collapsed. */
const storageKey = (k: string) => `sidebar_${k}_expanded`;
export const readExpanded = (k: string, fallback: boolean): boolean => {
    const v = scopedStorage.getItem(storageKey(k));
    // Allow-list the two values writeExpanded produces; junk (a hand-edited
    // or truncated entry) falls back to the section's default instead of
    // silently reading as "collapsed".
    if (v === '1') return true;
    if (v === '0') return false;
    return fallback;
};
export const writeExpanded = (k: string, v: boolean): void => {
    scopedStorage.setItem(storageKey(k), v ? '1' : '0');
};

/* ─── Remembered "is there anything behind this row?" answers ───
   Apps, Forms and Approvals are listed only when the person actually has
   something there, and that answer comes from the server a moment after the
   sidebar first paints. Remembering the last one per user keeps the menu from
   reshuffling on every load: the row renders in the shape it had when they
   last looked, and the fetch only corrects it when the answer really changed.
   An unknown answer (a first-ever load, a cleared browser) reads as "nothing":
   a row that appears a moment later is a far smaller surprise than one that
   vanishes from under the cursor. A failed request never writes, so the last
   good answer survives an offline moment instead of emptying the menu. */
const navHasKey = (k: string) => `sidebar_has_${k}`;
export const readNavHas = (k: string): boolean => scopedStorage.getItem(navHasKey(k)) === '1';
export const writeNavHas = (k: string, v: boolean): void => {
    scopedStorage.setItem(navHasKey(k), v ? '1' : '0');
};

/* ─── Published-app icon colour — the app's accent (validated hex), same
   default as AppList / AppsHomePage. No tile behind it, just the glyph. */
const APP_DEFAULT_ACCENT = '#0F766E';
const appAccent = (accentColor?: string | null): string => (/^#[0-9a-fA-F]{6}$/.test(accentColor || '') ? (accentColor as string) : APP_DEFAULT_ACCENT);
