import { AlertTriangle } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { EnginePgRequired } from './engineGate';

/**
 * App Studio: the notice for a feature the server refused because the app's data is not on the new
 * database yet (`engine_pg_required`, engineGate.ts). It says why in one sentence and, where the
 * server can move the data, offers the button that does it: `onMove` opens the data model, whose
 * save moves the data (save and move, EngineMoveNotice.tsx). On a server that keeps app data in
 * SQLite there is no button: only the administrator can change that.
 */

const ACTION_BTN = 'rounded-md border px-2 py-1 text-xs font-medium hover:bg-[var(--bg-tertiary)] border-[var(--border-default)] text-[var(--text-primary)] disabled:opacity-50';

export interface EnginePgRequiredNoticeProps {
    refusal: EnginePgRequired | null;
    onMove?: () => void;
    disabled?: boolean;
}

export default function EnginePgRequiredNotice({ refusal, onMove, disabled = false }: EnginePgRequiredNoticeProps) {
    const { t } = useTranslation();
    if (!refusal) return null;
    const title = t('studio_app_move.gate_title', 'This needs the data on the new database');
    return (
        <section role="status" aria-label={title} className="mb-3 rounded-lg border border-[var(--border-default)] p-3 flex flex-col gap-2">
            <div className="flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--warning-ink)]" aria-hidden="true" />
                <div className="flex flex-col gap-0.5">
                    <span className="text-sm font-medium text-[var(--text-primary)]">{title}</span>
                    <span className="text-xs text-[var(--text-secondary)]">
                        {refusal.moveOnSave
                            ? t('studio_app_move.gate_move_hint', 'This needs the data of the app on the new database. Move the data first: save the data model to move it.')
                            : t('studio_app_move.gate_server_hint', 'This needs the data of the app on the new database, and this server keeps app data in SQLite. Ask the administrator to switch the server to Postgres.')}
                    </span>
                </div>
            </div>
            {refusal.moveOnSave && onMove ? (
                <div className="pl-6">
                    <button type="button" className={ACTION_BTN} disabled={disabled} onClick={onMove}>
                        {t('studio_app_move.gate_move', 'Move the data')}
                    </button>
                </div>
            ) : null}
        </section>
    );
}
