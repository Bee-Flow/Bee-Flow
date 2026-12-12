import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { Button } from '@/ui/Button';
import Modal from '@/components/shared/Modal';
import useTranslation from '@/hooks/useTranslation';
import { useCodeAvailable } from '../code/useCodeAvailable';
import { useMayDo } from '../collab/buildRights';
import { useEditorChrome } from '../editor/EditorChromeContext';
import AppBrief from './AppBrief';
import type { ScreenSource } from './designBrief';

function ExistingAppBrief({ appId, source, onContinue }: { appId: string; source: ScreenSource; onContinue: (prompt: string) => void }) {
    const canCode = useCodeAvailable(appId);
    return <AppBrief source={source} onContinue={onContinue} canCode={canCode} />;
}

export default function ScreenBrief({ source, onEdit }: { source: ScreenSource; onEdit?: () => void }) {
    const { t } = useTranslation();
    const [open, show] = useState(false);
    const { askAi: ask, appId } = useEditorChrome() ?? {};
    const mayBuild = useMayDo('ai_builder');
    if (!ask || !onEdit || !mayBuild) return null;
    const prepare = (prompt: string) => {
        show(false);
        onEdit();
        ask(prompt);
    };
    return (
        <>
            <Button icon={Sparkles} size="sm" onClick={() => show(true)}>{t('studio_workspace.ai_screen', 'Build a screen with AI')}</Button>
            {open && <Modal open onClose={() => show(false)} size="xl" title={t('studio_workspace.screen_for', 'Screen for {table}', { table: source.name })}>
                {appId ? <ExistingAppBrief appId={appId} source={source} onContinue={prepare} />
                    : <AppBrief source={source} onContinue={prepare} />}
            </Modal>}
        </>
    );
}
