import FormField from '@/components/shared/FormField';
import SegmentedControl from '@/components/shared/SegmentedControl';
import useTranslation from '@/hooks/useTranslation';
import { SectionTitle } from '../AiBrowsingSettings';
import { updateScreen } from '../../state/definitionOps';
import { visualNodeName } from '../../editor/visualIdentity';
import type { ThemeSectionEntry, ThemeSectionProps } from '../themeSections';

/**
 * screen.kind for the screen on the canvas: a page (the key absent) or a dashboard, which sits on
 * the recessed ground under soft or elevated surfaces. The definition had it, only templates set
 * it; choosing Page removes the key again. A code screen only says that it is one.
 */
function ScreenKindSection({ definition, onCommit, disabled, screenId }: ThemeSectionProps) {
    const { t } = useTranslation();
    const screen = (definition?.screens || []).find((s) => s.id === screenId) || null;
    if (!screen) return null;
    // A code screen (definition version 5) is one code component that fills it: no layout to choose.
    if (screen.kind === 'code') {
        const visual = visualNodeName(definition, screen.sections?.[0]?.children?.[0], t);
        return (
            <div data-testid="screen-kind-settings">
                <SectionTitle>{t('studio_apps_sections.screen_kind.title', 'Screen layout')}</SectionTitle>
                <p className="text-sm text-[var(--ui-text)]" data-screen-kind="code">{visual ?? t('studio_code.screen_kind_code', 'Code screen')}</p>
                <p className="text-xs text-[var(--ui-text-muted)]">
                    {visual ? t('studio_component_ui.full_hint', 'This component fills the screen. Select it on the canvas to edit its appearance and behaviour.')
                        : t('studio_code.screen_kind_code_hint', 'This whole screen is one code component. Change it with the assistant or in the code panel.')}
                </p>
            </div>
        );
    }
    const value = screen.kind === 'dashboard' ? 'dashboard' : 'page';
    const commit = (next: string) => {
        if (next === value) return;
        const def = updateScreen(definition, screen.id, { kind: next === 'dashboard' ? 'dashboard' : null });
        if (def !== definition) onCommit(def);
    };
    return (
        <div data-testid="screen-kind-settings">
            <SectionTitle>{t('studio_apps_sections.screen_kind.title', 'Screen layout')}</SectionTitle>
            <FormField label={t('studio_apps_sections.screen_kind.label', 'Kind of screen')} hint={t('studio_apps_sections.screen_kind.hint', 'A dashboard sits on the recessed ground so its cards stand out (with soft or elevated surfaces).')}>
                <SegmentedControl
                    value={value}
                    onChange={commit}
                    options={[
                        { value: 'page', label: t('studio_apps_sections.screen_kind.page', 'Page') },
                        { value: 'dashboard', label: t('studio_apps_sections.screen_kind.dashboard', 'Dashboard') },
                    ]}
                    size="sm"
                    fullWidth
                    disabled={disabled}
                    ariaLabel={t('studio_apps_sections.screen_kind.label', 'Kind of screen')}
                />
            </FormField>
        </div>
    );
}

const entry: ThemeSectionEntry = { order: 10, Section: ScreenKindSection };
export default entry;
