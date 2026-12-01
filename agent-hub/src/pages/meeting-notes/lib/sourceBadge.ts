import { Cloud, MessageSquare, Mic, Upload, Video, type LucideIcon } from 'lucide-react';
import type { TranslateFn } from '@/hooks/useTranslation';

/**
 * Where a meeting came from, as the badge the list row and the meeting's header show (parity round 2026-11-28:
 * the old rail had a coloured badge with an icon; Teams, a live recording and an upload had none at all). Colours
 * are theme tokens only, so every theme re-tints them; the product names stay untranslated.
 */
type SourceKind = 'teams' | 'meet' | 'talk' | 'nextcloud' | 'recording' | 'upload';

export interface SourceBadgeMeta {
    kind: SourceKind;
    label: string;
    Icon: LucideIcon;
    /** The badge's tint as Tailwind classes on a theme token (background and text). */
    tone: string;
    /** "Imported automatically" for a Talk meeting the server picked up by itself. */
    title?: string;
}

const KIND_OF: Record<string, SourceKind> = {
    teams: 'teams',
    gmeet: 'meet',
    talk: 'talk',
    'talk-auto': 'talk',
    nextcloud: 'nextcloud',
    recording: 'recording',
    upload: 'upload',
};

const TONE = {
    info: 'bg-[var(--ui-info-soft)] text-[var(--ui-info)]',
    success: 'bg-[var(--ui-success-soft)] text-[var(--ui-success)]',
    accent: 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent-ink)]',
    neutral: 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]',
} as const;

/** A meeting that came from another service (Teams, Meet, Talk, Nextcloud): worth a badge in a list. A recording or an upload is how most meetings come in. */
export function isImportedSource(source: string | undefined | null): boolean {
    const kind = source ? KIND_OF[source] : undefined;
    return !!kind && kind !== 'recording' && kind !== 'upload';
}

export function sourceBadge(source: string | undefined | null, t: TranslateFn): SourceBadgeMeta | null {
    const kind = source ? KIND_OF[source] : undefined;
    if (!kind) return null;
    const auto = source === 'talk-auto' ? t('meetings_v2.source_auto', 'Imported automatically') : undefined;
    switch (kind) {
        case 'teams': return { kind, label: 'Teams', Icon: Video, tone: TONE.info };
        case 'meet': return { kind, label: 'Meet', Icon: Video, tone: TONE.success };
        case 'talk': return { kind, label: 'Talk', Icon: MessageSquare, tone: TONE.accent, title: auto };
        case 'nextcloud': return { kind, label: 'Nextcloud', Icon: Cloud, tone: TONE.accent };
        case 'recording': return { kind, label: t('meetings_v2.source_recording', 'Recording'), Icon: Mic, tone: TONE.neutral };
        default: return { kind, label: t('meetings_flow.source_upload', 'Uploaded'), Icon: Upload, tone: TONE.neutral };
    }
}
