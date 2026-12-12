import { LayoutTemplate, Plus } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { useAppEditor } from '../state/AppEditorContext';
import { addScreen, addSection } from '../state/definitionOps';
import { MAX_SECTIONS_PER_SCREEN } from '../state/structureOps';
import type { RefObject } from 'react';
import type { AppDefinition, AppScreen } from '../inspector/appDefinition';

interface AddSectionButtonProps {
    screen: AppScreen | null;
    definitionRef: RefObject<AppDefinition | null>;
    onCommit: ((def: AppDefinition) => void) | undefined;
    disabled: boolean;
}

/**
 * An app without a single screen (an import, or a build that stopped half-way) left the canvas
 * blank: nothing said what was missing or how to go on. Says so, and makes the first screen with
 * the same op as the "+" in the screen tabs.
 */
function NoScreens({ definitionRef, onCommit, disabled }: Omit<AddSectionButtonProps, 'screen'>) {
    const { t } = useTranslation();
    const { dispatch } = useAppEditor();
    const add = () => {
        const def = definitionRef.current;
        if (!def) return;
        const { def: next, screenId } = addScreen(def, { name: t('app_studio.screens.default_name', 'Screen {n}', { n: 1 }) });
        if (!screenId) return;
        onCommit?.(next);
        dispatch({ type: 'set_screen', screenId });
    };
    return (
        <div className="flex flex-col items-center gap-3 px-4 py-16 text-center" data-canvas-empty="no-screens">
            <LayoutTemplate className="h-6 w-6 text-[var(--text-tertiary)]" aria-hidden="true" />
            <p className="max-w-sm text-sm text-[var(--text-secondary)]">
                {t('studio_editor.canvas.no_screens', 'This app has no screens yet. Add one and fill it from the strip above, or describe it to the AI builder.')}
            </p>
            <button
                type="button"
                onClick={add}
                disabled={disabled}
                className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-50"
            >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {t('studio_editor.canvas.add_first_screen', 'Add a screen')}
            </button>
        </div>
    );
}

/**
 * "Add section" under the screen on the editor canvas: appends an empty section (the shared
 * addSection op, the same one app_add_section runs) and selects it, so its settings open in the
 * inspector. Outside the renderer's DOM, so the screen itself is laid out as in the running app.
 * A screen without sections says what goes there first; an app without screens offers the first.
 * A code screen offers none.
 */
export default function AddSectionButton({ screen, definitionRef, onCommit, disabled }: AddSectionButtonProps) {
    const { t } = useTranslation();
    const { dispatch } = useAppEditor();
    if (!screen) return <NoScreens definitionRef={definitionRef} onCommit={onCommit} disabled={disabled} />;
    // A code screen is one code component that fills it: a section added there would break it.
    if (screen.kind === 'code') return null;
    const count = (screen.sections || []).length;
    const full = count >= MAX_SECTIONS_PER_SCREEN;
    const add = () => {
        const def = definitionRef.current;
        if (!def || full) return;
        const { def: next, sectionId } = addSection(def, screen.id);
        if (!sectionId) return;
        onCommit?.(next);
        dispatch({ type: 'select_node', nodeId: sectionId });
    };
    return (
        <div className="ase-add-section flex-col items-center">
            {count === 0 ? (
                <p className="mb-2 text-center text-sm text-[var(--text-secondary)]" data-canvas-empty="no-sections">
                    {t('studio_editor.canvas.empty_screen', 'This screen is empty. Add a section, then drop components into it.')}
                </p>
            ) : null}
            <button
                type="button"
                data-add-section={screen.id}
                onClick={add}
                disabled={disabled || full}
                title={full ? t('studio_apps_sections.canvas.max', 'A screen holds at most {n} sections.', { n: MAX_SECTIONS_PER_SCREEN }) : undefined}
                className="inline-flex items-center gap-1.5 rounded-full border border-dashed px-3 py-1 text-xs font-medium border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-50"
            >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {t('studio_apps_sections.canvas.add', 'Add section')}
            </button>
        </div>
    );
}
