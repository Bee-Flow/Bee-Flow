// Shared "create knowledge base" form — replaces the near-identical inline
// create-KB blocks that were copy-pasted into KnowledgePanel, the old project
// detail page and the since-removed KnowledgeBasesSection (name input +
// description input + Cancel/Create buttons). Wire it to the useKnowledgeBases hook's create state:
//
//   const kb = useKnowledgeBases(...);
//   {kb.showCreateKB && (
//       <CreateKBModal
//           name={kb.newKBName} onNameChange={kb.setNewKBName}
//           description={kb.newKBDesc} onDescChange={kb.setNewKBDesc}
//           creating={kb.creatingKB} onCreate={kb.createKB} onCancel={kb.cancelCreateKB}
//       />
//   )}
//
// It is a presentational inline panel (the callers render it inside their own
// expand/collapse region); the container look can be tuned per consumer via
// `className`, `title`, and the placeholder props while keeping the shared
// input/button markup.

import type React from 'react';
import { useTranslation } from '../../hooks/useTranslation';
import { Button } from '@/ui/Button';
import { TextField } from '@/ui/fields';
import { cx, TEXT_MD } from '@/ui/cx';

interface CreateKBModalProps {
    name: string;
    onNameChange: (name: string) => void;
    description: string;
    onDescChange: (description: string) => void;
    onCreate: () => void;
    onCancel: () => void;
    creating?: boolean;
    title?: string;
    namePlaceholder?: string;
    descPlaceholder?: string;
    className?: string;
}

export default function CreateKBModal({
    name,
    onNameChange,
    description,
    onDescChange,
    onCreate,
    onCancel,
    creating = false,
    title,
    namePlaceholder = 'Knowledge base name',
    descPlaceholder = 'Description (optional)',
    className = 'space-y-3 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4',
}: CreateKBModalProps) {
    const { t } = useTranslation();
    return (
        <div className={className}>
            {title && (
                <h4 className={cx('m-0 font-medium text-[var(--ui-text)]', TEXT_MD)}>{title}</h4>
            )}
            <TextField value={name} onChange={(e: React.ChangeEvent<HTMLInputElement>) => onNameChange(e.target.value)}
                placeholder={namePlaceholder} aria-label={namePlaceholder} autoFocus
                className="w-full" />
            <TextField value={description} onChange={(e: React.ChangeEvent<HTMLInputElement>) => onDescChange(e.target.value)}
                placeholder={descPlaceholder} aria-label={descPlaceholder}
                className="w-full" />
            <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={onCancel}>
                    {t('knowledge.create_kbmodal_cancel', 'Cancel')}
                </Button>
                <Button variant="primary" onClick={onCreate} disabled={creating || !name.trim()}>
                    {creating ? 'Creating...' : 'Create'}
                </Button>
            </div>
        </div>
    );
}
