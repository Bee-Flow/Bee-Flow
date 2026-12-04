import { ScrollText, X } from 'lucide-react';
import { useState } from 'react';
import { useModuleLogs } from '@/api/queries/modules';
import { useTranslation } from '@/hooks/useTranslation';
import Modal from '../../shared/Modal';
import type { ModuleLogEntry } from '@/api/queries/modules.types';
import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Select } from '@/ui/fields';
import { IconButton } from '@/ui/IconButton';

interface ModuleLogsDialogProps {
    module: { id: string; name?: string };
    onClose: () => void;
}

// Live module log viewer (server-side ring buffer). Polls every 2s while open
// (the useModuleLogs hook owns the interval); level filter is server-side.

const LEVELS = ['debug', 'info', 'warn', 'error'];

const LEVEL_CLASS: Record<string, string> = {
    debug: 'text-[var(--ui-text-subtle)]',
    info: 'text-[var(--ui-text-muted)]',
    warn: 'text-[var(--ui-warning)]',
    error: 'text-[var(--ui-danger)]',
};

function formatTs(ts: number | string) {
    try {
        const d = new Date(ts);
        if (Number.isNaN(d.getTime())) return String(ts);
        return d.toLocaleTimeString(undefined, { hour12: false });
    } catch {
        return String(ts);
    }
}

export default function ModuleLogsDialog({ module, onClose }: ModuleLogsDialogProps) {
    const { t } = useTranslation();
    const [level, setLevel] = useState<string>('');
    const logsQuery = useModuleLogs(module.id, { level: level || null });
    const logs = logsQuery.data?.logs || [];
    const replica = logsQuery.data?.replica;

    return (
        <Modal
            open
            onClose={onClose}
            size="xl"
            data-testid="module-logs-dialog"
            // Above the detail drawer this opens from.
            zIndex={60}
            title={
                <span className="flex items-center gap-2 min-w-0">
                    <ScrollText className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                    <span className="truncate">{t('modules.logs_title', { name: module.name || module.id })}</span>
                </span>
            }
            headerActions={
                <div className="flex items-center gap-2">
                    <Select
                        value={level}
                        onChange={(e) => setLevel(e.target.value)}
                        aria-label={t('modules.logs_level_all')}
                        wrapperClassName="w-36"
                    >
                        <option value="">{t('modules.logs_level_all')}</option>
                        {LEVELS.map((l: string) => <option key={l} value={l}>{l}</option>)}
                    </Select>
                    <IconButton icon={X} size="sm" label={t('modules.close')} onClick={onClose} />
                </div>
            }
            footer={replica ? (
                <div className={cx('flex-1 text-[var(--ui-text-subtle)]', TEXT_XS)}>
                    {t('modules.logs_replica', { replica })}
                </div>
            ) : null}
        >
            <div className={cx('rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-3 py-2 font-mono', TEXT_SM)}>
                {logs.length === 0 ? (
                    <p className="m-0 text-[var(--ui-text-muted)]">{t('modules.logs_empty')}</p>
                ) : (
                    logs.map((row: ModuleLogEntry) => (
                        <div key={row.seq} className="flex gap-2 py-0.5">
                            <span className="shrink-0 text-[var(--ui-text-subtle)]">{formatTs(row.ts)}</span>
                            <span className={`w-12 shrink-0 ${LEVEL_CLASS[row.level] || 'text-[var(--ui-text-muted)]'}`}>
                                {row.level}
                            </span>
                            <span className="whitespace-pre-wrap break-all text-[var(--ui-text)]">{row.msg}</span>
                        </div>
                    ))
                )}
            </div>
        </Modal>
    );
}
