import type { LucideIcon } from 'lucide-react';

export const STATUS_KEYS = [
    'success',
    'error',
    'running',
    'queued',
    'paused',
    'cancelled',
    'awaiting_approval',
    'awaiting_form',
    'awaiting_time',
    'awaiting_callback',
    'skipped',
    'nothing_to_do',
    'partial',
    'handled_error',
    'pinned',
    'edited',
    'warning',
    'info',
    'idle',
] as const;

export type StatusKey = typeof STATUS_KEYS[number];

export interface StatusToken {
    solid: string;
    subtle: string;
    badge: string;
    /**
     * The raw custom property behind this row, for the surfaces that paint
     * with inline styles instead of Tailwind classes — the builder canvas
     * draws a card's border, its status ring, its pulse and its minimap
     * swatch from this one.
     *
     * RAW, never the `-ink` step: the ink is the darker (or, on the dark
     * themes, lighter) variant that keeps a WORD legible against the page,
     * while a 1.5px border is the colour itself. It is the same token
     * `subtle` and `badge` tint from — the invariant the test checks.
     *
     * `null` on the neutral rows. A canvas has no grey chrome to offer: a
     * neutral state keeps the card's ordinary border, which is exactly what
     * "this state makes no claim" looks like there.
     */
    cssVar: string | null;
    icon: LucideIcon;
    spin: boolean;
    /** i18n key — translate with `statusLabel(t, token)`, never render raw. */
    labelKey: string;
    /** English fallback, passed as t()'s second argument. */
    labelEn: string;
}

export type { SkipGroup, RunStepLike } from './statusTokens.helpers';
