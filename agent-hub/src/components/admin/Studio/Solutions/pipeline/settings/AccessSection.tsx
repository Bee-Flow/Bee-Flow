import { useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import Button from '@/components/shared/Button';
import type { StageSettings } from './stageSettingsModel';
import SolutionAccessDialog, { type SolutionRole } from '../../SolutionAccessDialog';

/**
 * Who may open and operate this stage, and as whom it runs (design 4.3).
 *
 * Access is the membership of the STAGE project, never inherited from Dev: the
 * same members dialog as the Solution's, opened on the stage's own project id.
 * Changing execution permissions is a separate organisation admin action.
 */

export interface AccessSectionProps {
    stageProjectId: string;
    stageName: string;
    role: string;
    runAs: StageSettings['runAs'];
    currentUserId: string | null;
    onLeft: () => void;
}

const asRole = (role: string): SolutionRole => (role === 'owner' || role === 'editor' ? role : 'viewer');

export default function AccessSection({ stageProjectId, stageName, role, runAs, currentUserId, onLeft }: AccessSectionProps) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    return (
        <div className="space-y-3" data-testid="settings-access">
            <div className="rounded-lg px-3 py-2 bg-[var(--bg-secondary)]" data-testid="access-run-as">
                <p className="text-[11px] uppercase tracking-wide text-[var(--text-tertiary)]">{t('stage_settings.run_as', 'Runs as')}</p>
                <p className="text-sm text-[var(--text-primary)]">
                    {runAs.organization ? t('stage_identity.organization', 'Organisation identity') : runAs.name || runAs.userId || t('stage_settings.run_as_unknown', 'Unknown')}
                </p>
                <p className="text-xs text-[var(--text-tertiary)]">
                    {runAs.organization ? (runAs.enabled ? t('stage_identity.autonomous', 'Automations use only the permissions granted to this stage.') : t('stage_identity.stopped', 'The organisation identity is disabled. New runs and resumptions are blocked.')) : t('stage_identity.human', 'Automations use this person’s accounts.')}
                </p>
            </div>
            <Button size="sm" variant="secondary" onClick={() => setOpen(true)} data-testid="access-open">
                {t('stage_settings.access_manage', 'Who can open this stage')}
            </Button>
            <SolutionAccessDialog
                open={open} onClose={() => setOpen(false)} projectId={stageProjectId} projectName={stageName}
                role={asRole(role)} currentUserId={currentUserId} onLeft={() => { setOpen(false); onLeft(); }}
            />
        </div>
    );
}
