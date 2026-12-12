import { useState } from 'react';
import { Combine, Workflow } from 'lucide-react';
import type { ModelTablesApi } from '@/api/studioWarehouseModels';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { CreateModelTable } from '../models/ModelTablesSection';
import KeyMapPanel from '../models/KeyMapPanel';
import type { TablesMapRead } from './useTablesMap';

export interface ModelInputs {
    read: TablesMapRead;
    appId: string | undefined;
    api: ModelTablesApi;
    disabled: boolean;
    onMade: (id: string) => void;
}

/** Start the same model from the map, the source just loaded or the transform workspace. */
export function useModelActions({ read, appId, api, disabled, onMade }: ModelInputs, initialFrom?: string) {
    const { t } = useTranslation();
    const [create, setCreate] = useState<string | null | undefined>(initialFrom);
    const [combine, setCombine] = useState(false);
    const view = read.models;
    const tables = view ? [...view.rawTables, ...view.tables] : [];
    const canCreate = !!appId && !!view?.rawTables.length;
    const close = () => { setCreate(undefined); setCombine(false); };
    const made = (id: string) => { close(); onMade(id); };
    const actions = (
        <>
            {canCreate ? <Button size="sm" icon={Workflow} disabled={disabled} onClick={() => setCreate(null)}>{t('studio_warehouse.models.add', 'New model table')}</Button> : null}
            {appId && tables.length > 1 ? <Button size="sm" icon={Combine} disabled={disabled} onClick={() => setCombine(true)}>{t('studio_model.km.title', 'One table from several sources')}</Button> : null}
        </>
    );
    const dialog = appId && view && !disabled ? (
        <>
            {canCreate && create !== undefined ? <CreateModelTable api={api} appId={appId} view={view} initialFrom={create} t={t} onClose={close} onMade={made} /> : null}
            {combine ? <KeyMapPanel appId={appId} tables={tables} disabled={disabled} onClose={close} onMade={made} /> : null}
        </>
    ) : null;
    return { actions, dialog, create: canCreate && !disabled ? setCreate : undefined };
}
