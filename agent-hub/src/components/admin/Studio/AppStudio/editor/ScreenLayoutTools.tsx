import { useState } from 'react';
import { Code2, Expand, PanelsTopLeft } from 'lucide-react';
import CmdButton from '@/components/shared/ribbon/CmdButton';
import useTranslation from '@/hooks/useTranslation';
import type { AppDefinition, AppScreen } from '../inspector/appDefinition';
import { changeCodeLayout, screenComponent } from '../state/codeLayout';
import { useAppEditor } from '../state/AppEditorContext';
import { useMayDo } from '../collab/buildRights';
import { useEditorChrome } from './EditorChromeContext';
import CodeDrawer from '../code/CodeDrawer';
import AskAiButton from '../inspector/AskAiButton';
import { CompactComponentBar } from './ComponentRibbon';
import { visualComponentName } from './visualIdentity';

type Props = { onCommit?: (def: AppDefinition) => void };

interface ScreenTools extends Props {
    definition: AppDefinition;
    screen: AppScreen;
    component: { name: string; id: string };
    disabled: boolean;
}

function CustomTools({ definition, screen, component, onCommit, disabled }: ScreenTools) {
    const { t } = useTranslation();
    const chrome = useEditorChrome();
    const [open, setOpen] = useState(false);
    const full = screen.kind === 'code';
    const visual = visualComponentName(definition, component.name, t);
    const prompt = visual
        ? t('studio_component_ui.change', 'Update “{name}” on this screen. Keep the existing data, actions and permissions. Make the following change', { name: visual })
        : t('studio_workspace.custom_screen_ask', 'Update the custom screen “{name}”. Keep its data connections, actions and access rules. Make the following change', { name: screen.name || component.name });
    return (
        <div className="flex flex-wrap items-center gap-1">
            {chrome?.hasAssistant && chrome.askAi && (
                <AskAiButton disabled={disabled} onClick={() => chrome.askAi?.(prompt + '\n', { nodeId: component.id })}>
                    {t('studio_workspace.custom_screen_edit', 'Change with AI')}
                </AskAiButton>
            )}
            <CmdButton icon={full ? PanelsTopLeft : Expand}
                label={full ? t('studio_workspace.on_page', 'Use in a page') : t('studio_workspace.full_screen', 'Fill screen')}
                desc={full ? t('studio_workspace.on_page_hint', 'Keep this screen as a component and add other content above or below it.') : t('studio_workspace.full_screen_hint', 'Let this component use the full screen inside the app. All data, actions and access rules stay connected.')}
                disabled={!onCommit || disabled}
                onClick={() => onCommit?.(changeCodeLayout(definition, screen.id))} />
            {chrome?.appId && !visual && (
                <>
                    <CmdButton icon={Code2} label={t('studio_code.open_code', 'Open code')} disabled={disabled} onClick={() => setOpen(true)} />
                    {open && <CodeDrawer appId={chrome.appId} focus={component.name} open onClose={() => setOpen(false)} />}
                </>
            )}
        </div>
    );
}

/** Full screens have one root. Switch to a page before offering controls that would add a sibling. */
export default function ScreenLayoutTools({ onCommit }: Props) {
    const { t } = useTranslation();
    const { definition, screenId, streamLock } = useAppEditor();
    const allowed = useMayDo('code_write');
    const screens = definition?.screens ?? [];
    const page = screens.find(s => s.id === screenId) ?? screens[0];
    if (!definition || !page) return null;
    const component = allowed ? screenComponent(definition, page) : null;
    const full = page.kind === 'code';
    return (
        <>
            {component && (
                <CustomTools definition={definition} screen={page} component={component} onCommit={onCommit} disabled={streamLock} />
            )}
            {full && !component && <span className="text-[var(--text-secondary)]">{t('studio_workspace.custom_screen', 'Custom screen')}</span>}
            {!full && <CompactComponentBar onCommit={onCommit} />}
        </>
    );
}
