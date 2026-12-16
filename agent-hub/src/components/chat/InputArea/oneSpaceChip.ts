import type { TranslateFn } from '@/hooks/useTranslation';
import type { OneSpacePage } from '@/utils/oneSpacePage';

function actionSummary(page: OneSpacePage, t: TranslateFn) {
    if (!page.pageId) return t('chat_state.tools', 'Tools');
    const scope = page.screenOnly ? t('chat.composer.screen_controls', 'Screen controls') : t('common.actions', 'Actions');
    const permission = page.flow && page.approval === 'all' ? t('chat.composer.full_access', 'Full access') : t('common.on', 'On');
    return `${scope} — ${permission}`;
}

/** Titles from native app overview pages can repeat the app name. */
export function pageSource(page: OneSpacePage) {
    return [page.label, page.title === page.label ? undefined : page.title].filter(Boolean).join(' · ');
}

export function oneSpaceChip(page: OneSpacePage, t: TranslateFn) {
    const memory = t('chat.composer.tools_memory', 'Memory');
    return {
        id: 'onespace-page',
        label: ['OneSpace', pageSource(page)].filter(Boolean).join(' · '),
        detail: `${actionSummary(page, t)} · ${memory} — ${t('common.off', 'Off')}`,
        removeLabel: t('chat_file_viewer.chip_remove', 'Remove {label}', { label: 'OneSpace' }),
    };
}

export function officeChip(name: string, t: TranslateFn) {
    return {
        id: 'onespace-document',
        label: name ? 'OneSpace · ' + name : 'OneSpace',
        detail: t('chat.composer.nextcloud_document', 'Office only · Web and memory off'),
        ...(name ? { removeLabel: t('chat_file_viewer.chip_remove', 'Remove {label}', { label: 'OneSpace' }) } : {}),
    };
}
