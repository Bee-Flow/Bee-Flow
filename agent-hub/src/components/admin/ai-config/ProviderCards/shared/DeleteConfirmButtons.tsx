// Two-step confirm-delete control, shared by the provider API-key panes, the
// Azure and Vertex forms, the runtime rows and RerankerConfig. Render it
// conditionally ({hasKey && <DeleteConfirmButtons ... />}): unmounting after a
// successful delete resets the confirm state; on a failed delete it stays in
// the confirm state so the user can retry.
//
// Without a `label` the trigger is an icon button named by `title`; with one
// (the "Key" / "Endpoint" buttons of the multi-field forms) it is a quiet
// button with a bin icon and the label. The confirm step holds the danger
// button, as the kit asks: danger only inside a confirmation.

import { useState } from 'react';
import { Trash2, X } from 'lucide-react';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { useTranslation } from '@/hooks/useTranslation';

interface DeleteConfirmButtonsProps {
    onConfirm: () => void;
    label?: string;
    title?: string;
}

const DeleteConfirmButtons = ({ onConfirm, label, title }: DeleteConfirmButtonsProps) => {
    const { t } = useTranslation();
    const [confirming, setConfirming] = useState(false);
    const cancel = t('admin_ai_config.cancel', 'Cancel');

    if (!confirming) {
        return label === undefined
            ? <IconButton icon={Trash2} size="sm" label={title ?? ''} onClick={() => setConfirming(true)} />
            : <Button variant="ghost" size="sm" icon={Trash2} title={title} onClick={() => setConfirming(true)}>{label}</Button>;
    }

    return (
        <>
            <Button variant="danger" size="sm" onClick={onConfirm}>
                {t('admin_ai_config.confirm', 'Confirm')}
            </Button>
            <IconButton icon={X} size="sm" label={cancel} onClick={() => setConfirming(false)} />
        </>
    );
};

export default DeleteConfirmButtons;
