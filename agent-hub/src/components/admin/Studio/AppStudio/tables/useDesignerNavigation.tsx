import { useEffect, useRef, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import type { TablesManagerProps } from './TablesManager';
import type { DataModelState } from './useDataModel';

/** Opened from a card of the Tables tab: that table is selected first, and the model's load keeps a selection it finds. */
export function useFocusTable(open: boolean, tableId: string | null | undefined, select: (id: string) => void) {
    useEffect(() => { if (open && tableId) select(tableId); }, [open, tableId, select]);
}

/** Enter a named tool only once per opening, after its table is available. */
export function useDesignerTarget(props: TablesManagerProps, data: DataModelState, canShowRows: boolean) {
    const entered = useRef(false);
    useEffect(() => {
        if (!props.open) { entered.current = false; return; }
        if (!props.startAt || !data.model || data.loading || entered.current) return;
        if (props.startAt === 'rows' && !canShowRows) return;
        entered.current = true;
        if (props.startAt === 'new') data.addTable();
        else data.setActiveTab(props.startAt);
    }, [props.open, props.startAt, data, canShowRows]);
}

export function useDesignerExit({ onClose }: TablesManagerProps, { dirty, saving }: DataModelState) {
    const [discard, setDiscard] = useState(false);
    const { t } = useTranslation();
    const close = () => {
        if (saving) return;
        if (dirty) setDiscard(true);
        else onClose?.();
    };
    const dialog = <ConfirmDialog open={discard} destructive
        title={t('studio_workspace.discard_title', 'Discard table changes?')}
        description={t('studio_workspace.discard_note', 'Your unsaved changes to tables and connectors will be lost.')}
        cancelLabel={t('studio_workspace.stay', 'Keep editing')} confirmLabel={t('studio_workspace.discard', 'Discard changes')}
        onCancel={() => setDiscard(false)} onConfirm={() => { setDiscard(false); onClose?.(); }} />;
    return { close, dialog };
}
