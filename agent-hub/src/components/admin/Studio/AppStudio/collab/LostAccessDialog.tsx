import { useQuery } from '@tanstack/react-query';
import Modal from '@/components/shared/Modal';
import useTranslation from '@/hooks/useTranslation';
import { studioAppsApi } from '../studioAppsApi';

interface LostAccessDialogProps {
    open: boolean;
    appId: string | undefined;
    /** Back to the Studio's list of apps. */
    onClose?: () => void;
    /** Open the app as the people it is published to use it; offered only when this person may. */
    onOpenAsViewer?: () => void;
}

/**
 * Said when the person no longer builds the app (the owner took them off its builders, or they left,
 * while the editor was open): one sentence, and the ways on: back to the Studio, or the app itself when it is
 * published to them. Nothing in the editor can be saved any more, so it offers no retry.
 */
export default function LostAccessDialog({ open, appId, onClose, onOpenAsViewer }: LostAccessDialogProps) {
    const { t } = useTranslation();
    const mayUse = useMayUse(open ? appId : undefined);
    const close = () => onClose?.();
    const footer = (
        <div className="flex justify-end gap-2">
            {mayUse && onOpenAsViewer ? (
                <button type="button" onClick={onOpenAsViewer} className="rounded-lg px-3 py-1.5 text-sm hover:bg-[var(--bg-card-hover)] [color:var(--text-primary)]! [background:var(--bg-tertiary)]!">
                    {t('studio_builders.lost_open_app', 'Use the app')}
                </button>
            ) : null}
            <button type="button" onClick={close} className="rounded-lg px-3 py-1.5 text-sm font-medium bg-[var(--accent-primary)] text-[var(--accent-primary-fg)]">
                {t('studio_builders.lost_to_studio', 'Back to the Studio')}
            </button>
        </div>
    );
    return (
        <Modal open={open} onClose={close} size="sm" role="alertdialog" footer={footer} disableBackdropClose
            title={t('studio_builders.no_longer_builder', 'You no longer build this app.')}
            description={mayUse
                ? t('studio_builders.lost_desc_use', 'You are not one of its builders now, so changes you make here are not saved. You can still use the app.')
                : t('studio_builders.lost_desc', 'You are not one of its builders now, so changes you make here are not saved.')}
        />
    );
}

/** Whether the app opens for this person as one it is published to (GET /:id answers its published copy). */
function useMayUse(appId: string | undefined): boolean {
    const read = useQuery({
        queryKey: ['studio-app-use', appId],
        queryFn: async () => (await studioAppsApi.getApp(String(appId)) as { readOnly?: boolean } | null)?.readOnly === true,
        enabled: !!appId, retry: false, staleTime: 60_000,
    });
    return read.data === true;
}
