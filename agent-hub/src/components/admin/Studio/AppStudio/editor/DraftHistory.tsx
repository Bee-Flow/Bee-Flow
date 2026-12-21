import { Redo2, Undo2 } from 'lucide-react';
import IconButton from '@/components/shared/IconButton';
import { useAppEditor } from '../state/AppEditorContext';
import useTranslation from '@/hooks/useTranslation';

interface DraftHistoryProps {
    canUndo?: boolean;
    canRedo?: boolean;
    onUndo?: () => void;
    onRedo?: () => void;
}

/** The same draft can change through the assistant while the author stays in Preview. */
export default function DraftHistory({ canUndo, canRedo, onUndo, onRedo }: DraftHistoryProps) {
    const { t } = useTranslation();
    const { streamLock } = useAppEditor();
    return (
        <div className="flex shrink-0 items-center gap-0.5">
            <IconButton ariaLabel={t('app_studio.header.undo', 'Undo')} size="sm" disabled={!canUndo || streamLock} onClick={onUndo}>
                <Undo2 />
            </IconButton>
            <IconButton ariaLabel={t('app_studio.header.redo', 'Redo')} size="sm" disabled={!canRedo || streamLock} onClick={onRedo}>
                <Redo2 />
            </IconButton>
        </div>
    );
}
