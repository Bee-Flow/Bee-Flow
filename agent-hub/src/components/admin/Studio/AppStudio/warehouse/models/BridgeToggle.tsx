/**
 * A table with two links (a customer and a segment) can say that each of its rows is one pair: one
 * customer can be in many segments. A measure may then be split by the other side: a row counts in
 * each segment of its customer, so the segments add up to more than the total, and the total never
 * counts a row twice. Shown in the Links panel only for a table with exactly two links.
 */
import type { ModelTablesView, ModelTableView } from '@/api/studioWarehouseModels';
import { timeApi, type TimeApi } from '@/api/studioWarehouseTime';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { Switch } from '@/ui/fields';
import { useModelChange } from './modelTableQueries';
import { bridgeChoice } from './timeModel';

export interface BridgeToggleProps {
    appId: string;
    view: ModelTablesView;
    table: ModelTableView;
    disabled?: boolean;
    /** Injectable for tests. */
    time?: TimeApi;
}

export default function BridgeToggle({ appId, view, table, disabled = false, time = timeApi }: BridgeToggleProps) {
    const { t } = useTranslation();
    const save = useModelChange(appId, (on: boolean) => time.setBridge(appId, table.id, on));
    const choice = bridgeChoice(view, table);
    if (!choice.can) return null;
    const [a, b] = choice.names;
    const label = t('studio_time.bridge.label', 'One of {a} can be in several of {b}', { a, b });
    return (
        <div className="flex flex-col gap-1.5 border-t pt-2 border-[var(--border-default)]" data-testid="bridge-toggle">
            <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[var(--text-primary)]">{label}</span>
                <Switch checked={choice.on} disabled={disabled || save.isPending} label={label}
                    onChange={(on) => save.mutate(on, { onError: (e) => toast.error(e instanceof Error ? e.message : t('studio_time.bridge.failed', 'The setting could not be saved.')) })} />
            </div>
            <p className="text-xs text-[var(--text-tertiary)]">{t('studio_time.bridge.hint', 'Each row of this table is one pair. A measure split by {b} counts a row in each of them, so the parts add up to more than the total; the total counts every row once.', { b })}</p>
        </div>
    );
}
