// New project (proposal 5.7.4): a dialog, not a page. A name, a description
// and one sentence about who can see it. The icon tile is a button that opens
// the icon and colour choice; the pickers are not laid out in the form.
// Instructions for Bee are step 2 of the start checklist on the Overview,
// and inviting colleagues step 1, so the dialog asks for neither.

import React, { useState } from 'react';
import { useCreateProject, type Project } from '@/api/queries/projects';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import { logger } from '@/utils/logger';
import Modal from '../../shared/Modal';
import useConfirm from '../../shared/useConfirm';
import { ColorSwatches, DescriptionField, IconPicker, NameField } from './ProjectIdentityFields';
import { projectErrorText } from './projectErrorText';
import { DEFAULT_PROJECT_COLOR, DEFAULT_PROJECT_ICON, projectTileStyle } from './projectVisuals';
import { ErrorText, PrimaryButton, SecondaryButton } from './workspaceUi';

interface CreateDraft {
    name: string;
    description: string;
    icon: string;
    color: string;
}

const EMPTY_DRAFT: CreateDraft = { name: '', description: '', icon: DEFAULT_PROJECT_ICON, color: DEFAULT_PROJECT_COLOR };

/** The icon on its colour; a click shows the icon and colour choice under the fields. */
function IconTile({ draft, open, onToggle }: { draft: CreateDraft; open: boolean; onToggle: () => void }) {
    const { t } = useTranslation();
    return (
        <button type="button" onClick={onToggle} aria-expanded={open} data-testid="project-create-icon"
            aria-label={t('project_frame.create.icon', 'Change the icon and colour')}
            className={cx('shrink-0 rounded-xl', FOCUS_RING)}>
            {/* The tile's colour is the project's own, chosen from the swatches: a style, like every project tile. */}
            <span className="grid place-items-center" style={projectTileStyle(draft.color, 44)} aria-hidden="true">{draft.icon}</span>
        </button>
    );
}

export default function ProjectCreateForm({ onCancel, onCreated }: {
    onCancel: () => void;
    onCreated?: (project: Project) => void;
}) {
    const { t } = useTranslation();
    const create = useCreateProject();
    const [draft, setDraft] = useState<CreateDraft>(EMPTY_DRAFT);
    const [nameError, setNameError] = useState<string | null>(null);
    const [looks, setLooks] = useState(false);

    function set<K extends keyof CreateDraft>(key: K) {
        return (value: CreateDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));
    }

    const { confirm, confirmDialog } = useConfirm();
    // With something filled in, leaving asks first.
    const leave = async () => {
        const typed = !!draft.name.trim() || !!draft.description.trim();
        if (!typed || await confirm({
            title: t('project_flow.create.leave_title', 'Discard this project?'),
            description: t('project_flow.create.leave_body', 'What you filled in is lost.'),
            confirmLabel: t('project_flow.create.leave_confirm', 'Discard'),
            cancelLabel: t('project_home.settings.leave_stay', 'Keep editing'),
            destructive: true,
        })) onCancel();
    };

    const submit = async (e?: React.FormEvent) => {
        e?.preventDefault();
        const name = draft.name.trim();
        if (!name) { setNameError(t('project_home.create.name_required', 'Give the project a name.')); return; }
        setNameError(null);
        try {
            const created = await create.mutateAsync({
                name, description: draft.description.trim(), icon: draft.icon, color: draft.color, kind: 'workspace',
            });
            onCreated?.(created);
        } catch (err) { logger.debug('the mutation\'s error is rendered below', err); }
    };

    return (
        <Modal open onClose={() => { if (looks) setLooks(false); else void leave(); }} size="md" title={t('project_home.create.title', 'New project')} disableEscapeClose={create.isPending}
            data-testid="project-create"
            footer={(
                <div className="flex w-full items-center justify-end gap-2">
                    <SecondaryButton onClick={() => void leave()} disabled={create.isPending}>{t('project_home.cancel', 'Cancel')}</SecondaryButton>
                    <PrimaryButton type="submit" form="project-create-form" busy={create.isPending} data-testid="project-create-submit">
                        {t('project_home.create.submit', 'Create project')}
                    </PrimaryButton>
                </div>
            )}>
            <form id="project-create-form" onSubmit={submit} noValidate className="flex flex-col gap-4">
                <div className="flex items-start gap-3">
                    <IconTile draft={draft} open={looks} onToggle={() => setLooks((v) => !v)} />
                    <div className="flex min-w-0 flex-1 flex-col gap-4">
                        <NameField value={draft.name} onChange={set('name')} autoFocus disabled={create.isPending} error={nameError} />
                        <DescriptionField value={draft.description} onChange={set('description')} disabled={create.isPending} />
                    </div>
                </div>
                {looks && (
                    <div className="grid gap-5 rounded-lg border border-[var(--ui-border)] p-3 sm:grid-cols-2" data-testid="project-create-looks">
                        <IconPicker value={draft.icon} onChange={set('icon')} disabled={create.isPending} />
                        <ColorSwatches value={draft.color} onChange={set('color')} disabled={create.isPending} />
                    </div>
                )}
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="project-create-who">
                    {t('project_frame.create.who', 'Only you can see this project until you add people. You can invite colleagues right after creating it.')}
                </p>
                <ErrorText testId="project-create-error">{create.error ? projectErrorText(t, create.error, t('project_home.create.failed', 'Could not create the project.')) : null}</ErrorText>
            </form>
            {confirmDialog}
        </Modal>
    );
}
