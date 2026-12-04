/**
 * How a version of a library file came to be, in the web's words
 * (components/files/libraryVersions.ts).
 */

import type { TranslateFn } from '@/core/i18n';

import type { FileVersion } from '../api/libraryReaders';

export function versionOrigin(t: TranslateFn, v: Pick<FileVersion, 'by' | 'from'>): string {
    if (v.by === 'restore') return t('chat_sources.restored_from', 'Restored from version {version}', { version: v.from ?? '' });
    if (v.by === 'edit') return t('chat_sources.made_by_bee', 'Made by Bee');
    if (v.by === 'conversation') return t('documents_overview.version.from_chat', 'From a chat');
    if (v.by === 'blank') return t('documents_overview.version.blank', 'Started empty');
    return t('documents_overview.version.added', 'Added');
}
