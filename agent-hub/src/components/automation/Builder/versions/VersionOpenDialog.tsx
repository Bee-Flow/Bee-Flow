import { X } from 'lucide-react';
import Modal from '@/components/shared/Modal';
import DiagramPaneJs from '../DiagramPane';
import useTranslation from '@/hooks/useTranslation';
import { useVersionDefinitionQuery } from '@/api/queries/automation/versions';

// DiagramPane is JavaScript; say which props this read-only use passes.
const DiagramPane = DiagramPaneJs;

interface Props {
    automationId: string;
    versionId: string;
    version: number;
    title: string;
    readOnly?: boolean;
    onClose: () => void;
}

/** "Open (read-only)": the stored version on the ordinary canvas, with pan and zoom but no editing. */
export default function VersionOpenDialog({ automationId, versionId, version, title, onClose, readOnly }: Props) {
    const { t } = useTranslation();
    const def = useVersionDefinitionQuery(automationId, versionId);
    return (
        <Modal
            open
            onClose={onClose}
            headerActions={
                <button type="button" onClick={onClose} aria-label={t('common.close', 'Close')}
                    className="shrink-0 rounded-lg p-2 text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]">
                    <X size={18} />
                </button>
            }
            size="auto"
            zIndex={1000}
            title={t('automations.versions.openTitle', 'v{version} · {title}', { version, title })}
            description={readOnly ? t('automation_canvas.version_viewer', 'Read-only version') : t('automations.versions.openHint', 'Read-only. Restore this version to edit it again.')}
            className="max-w-[1600px] w-[94vw]"
        >
            <div className="h-[70vh] min-h-[320px] rounded-lg border border-[var(--border-default)] overflow-hidden">
                {def.isError ? (
                    <div role="alert" className="p-4 text-[13px] text-[var(--error-ink)]">
                        {t('automations.versions.loadFailed', 'This version could not be loaded.')}
                        <button type="button" className="ml-2 underline" onClick={() => def.refetch()}>
                            {t('automation_canvas.retry_open', 'Try again')}
                        </button>
                    </div>
                ) : def.data ? (
                    <DiagramPane definition={def.data} editable={false} />
                ) : (
                    <div className="p-4 text-[12px] text-[var(--text-tertiary)]">{t('common.loading', 'Loading…')}</div>
                )}
            </div>
        </Modal>
    );
}
