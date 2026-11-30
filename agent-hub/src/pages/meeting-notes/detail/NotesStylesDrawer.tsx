import { useCallback } from 'react';
import { Drawer } from '@/ui/Drawer';
import { useSummaryTemplatesQuery } from '@/api/queries/meetingLibrary';
import useTranslation from '@/hooks/useTranslation';
import TemplateManager from './TemplateManager';
import type { SummaryTemplates } from './summaryTemplates.types';

/**
 * Notes styles, where the notes are (moved here from Settings): the member's
 * own summary styles, to add, change, delete, or set as the default for new
 * meetings. Picking one for one meeting stays in that meeting's Regenerate
 * menu; the organisation's styles stay with the administrators.
 */
export default function NotesStylesDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
    const { t } = useTranslation();
    const query = useSummaryTemplatesQuery();
    const data: SummaryTemplates | null = query.data ?? null;
    const { refetch } = query;
    const reload = useCallback(() => { void refetch(); }, [refetch]);
    const mine = (data?.custom || []).filter((tpl) => tpl.scope === 'user');

    return (
        <Drawer open={open} onClose={onClose} title={t('meetings_page.styles_title', 'Notes styles')}>
            <p className="m-0 mb-3 text-[var(--ui-text-muted)]">
                {t('meetings_page.styles_intro', 'A notes style tells Bee how to write the notes of a meeting. Save your own, and choose one as the default for new meetings.')}
            </p>
            {query.isError ? (
                <p className="m-0 text-[var(--ui-text-muted)]" role="status">{t('meetings_page.styles_unavailable', 'Notes styles could not be loaded.')}</p>
            ) : (
                <TemplateManager
                    templates={mine}
                    builtins={data?.builtins || []}
                    canManageOrg={false}
                    defaultScope="user"
                    emptyHint={t('meetings_page.styles_empty', 'You have no notes styles of your own yet.')}
                    onReload={reload}
                />
            )}
        </Drawer>
    );
}
