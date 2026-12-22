import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { Button } from '@/ui/Button';
import Modal from '@/components/shared/Modal';
import useTranslation from '@/hooks/useTranslation';
import { useMayDo } from '../collab/buildRights';
import { useEditorChrome } from '../editor/EditorChromeContext';
import AppBrief from './AppBrief';
import type { ScreenSource } from './designBrief';

export default function ScreenBrief({ source, onEdit }: { source: ScreenSource; onEdit?: () => void }) {
    const { t } = useTranslation();
    const [open, show] = useState(false);
    const { askAi: ask } = useEditorChrome() ?? {};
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
                <AppBrief source={source} onContinue={prepare} />
            </Modal>}
        </>
    );
}
