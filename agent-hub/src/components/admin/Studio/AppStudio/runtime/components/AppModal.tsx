import { X } from 'lucide-react';
import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import Modal from '@/components/shared/Modal';
import AppPortalScope from '../AppPortalScope';
import { useRuntime } from '../RuntimeContext';
import { standaloneUi, usePublishedUiState } from '../uiState';
import { initialModalOpen } from '../initialUi';
import { gridClasses, gridColumnStyle, spaceSteps } from '../styleResolver';
import type { ModalPlacement, ModalSize } from '@/components/shared/Modal';
import type { NodeStyle } from '../../inspector/appDefinition';
import type { NodeProps } from './appNode.types';

/**
 * App Studio runtime — 'modal' (container). Spec: server/appStudio/componentSpecs.js.
 *
 * Run mode  — a portaled overlay (shared <Modal>) opened either by the modal's
 *             built-in trigger button (triggerLabel) or by an `open_modal`
 *             action targeting this modal's id. Since the action runner drives
 *             opening out-of-band, the instance registers a setter in its surface.
 * Edit mode — an inline, labelled panel so the modal's content is visible and
 *             its children stay selectable/editable on the canvas.
 */

interface ModalNodeProps {
    title?: string | null;
    size?: string;
    placement?: string;
    triggerLabel?: string | null;
}

export function openAppModal(id: string, ui = standaloneUi) {
    ui.setUiState(id, 'open', true);
}

export function closeAppModal(id: string, ui = standaloneUi) {
    ui.setUiState(id, 'open', false);
}

const MODAL_SIZE: Record<string, ModalSize> = { sm: 'sm', md: 'md', lg: 'lg' };
// Whitelist, not passthrough: an unknown stored value degrades to the classic
// centered dialog instead of handing the shared component a class it lacks.
const MODAL_PLACEMENT: Record<string, ModalPlacement> = { center: 'center', left: 'left', right: 'right', bottom: 'bottom' };

/**
 * design.motion 'expressive' (since 3): the centred dialog eases in. The panel is portaled
 * outside the app root, so it carries its own class (css/motion.css); the edge placements
 * already slide in.
 */
const dialogMotionClass = (design: { motion?: string } | null | undefined, placement: ModalPlacement) =>
    (design?.motion === 'expressive' && placement === 'center' ? 'app-modal--expressive' : undefined);

export default function AppModal({ node, children }: NodeProps<ModalNodeProps>) {
    const { t } = useTranslation();
    const { mode, initialUi, appDesign } = useRuntime();
    const { title = null, size = 'md', placement = 'center', triggerLabel = null } = node.props || {};
    const [open, setOpen] = useState(() => mode === 'run' && initialModalOpen(initialUi, node.id));

    usePublishedUiState('open', node.id, open, (next) => setOpen(next === true), mode === 'run');

    const gap = Number.isFinite(node.style?.gap) ? (node.style as NodeStyle).gap : 3;
    const grid = (
        <div
            className={`app-grid${gridClasses(node)} bfa-modal__body`}
            style={{ ...gridColumnStyle(node.style), gap: spaceSteps(gap) }}
        >
            {children}
        </div>
    );

    // Edit mode — an inline labelled panel (never a portal) so the canvas can
    // show and edit the modal's contents in place.
    if (mode === 'edit') {
        return (
            <div
                className="w-full border [border-color:var(--border-default)] [border-radius:var(--app-radius)] [background:var(--bg-card)] bfa-modal__root"
                data-app-modal="edit"
            >
                <div
                    className="flex items-center gap-2 px-3 py-2 border-b [border-color:var(--border-default)]!"
                >
                    <span
                        className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded [background:var(--app-primary-soft)] [color:var(--app-primary)]!"
                    >
                        {t('studio_apps_runtime.modal.badge', 'Modal')}
                    </span>
                    <span className="text-sm font-medium truncate text-[var(--text-primary)]">
                        {title || t('studio_apps_runtime.modal.untitled', 'Untitled dialog')}
                    </span>
                </div>
                <div className="p-3">{grid}</div>
            </div>
        );
    }

    // Run mode — a trigger (when configured) plus the portaled dialog.
    return (
        <>
            {triggerLabel ? (
                <button
                    type="button"
                    onClick={() => setOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-medium [background:var(--app-primary)] [color:var(--app-primary-contrast)]! [border-radius:var(--app-radius)] bfa-modal__trigger"
                    data-app-modal-trigger={node.id}
                >
                    {triggerLabel}
                </button>
            ) : null}
            {/* shared/Modal only draws a close control when it is handed one,
                and none was — so the dialog had no visible way out at all and
                the viewer had to discover Escape or a backdrop click. The
                header only renders when there is something in it, hence the
                fallback title: a dialog with a close button and no heading
                would be a bare X floating over the content. */}
            <AppPortalScope open={open}>
            <Modal
                open={open}
                onClose={() => setOpen(false)}
                title={title || t('studio_apps_runtime.modal.dialog', 'Dialog')}
                size={MODAL_SIZE[size] || 'md'}
                placement={MODAL_PLACEMENT[placement] || 'center'}
                className={dialogMotionClass(appDesign, MODAL_PLACEMENT[placement] || 'center')}
                headerActions={(
                    <button
                        type="button"
                        onClick={() => setOpen(false)}
                        aria-label={t('studio_apps_runtime.modal.close', 'Close dialog')}
                        className="inline-flex items-center justify-center w-7 h-7 rounded-md hover:bg-[var(--bg-tertiary)] focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--text-secondary)] [color:var(--text-secondary)] bfa-modal__close"
                        data-app-modal-close={node.id}
                    >
                        <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                )}
            >
                {grid}
            </Modal>
            </AppPortalScope>
        </>
    );
}
