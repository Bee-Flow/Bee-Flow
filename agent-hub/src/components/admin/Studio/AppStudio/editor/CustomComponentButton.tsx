import { useLayoutEffect, useRef, useState } from 'react';
import { Blocks, PanelsTopLeft, Plus } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { errorBodyRecord } from '@/utils/caughtError';
import { Button } from '@/ui/Button';
import Modal from '@/components/shared/Modal';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { createCustomComponent, type NewComponent } from '../code/appCodeApi';
import type { AppDefinition } from '../inspector/appDefinition';
import { useAppEditor } from '../state/AppEditorContext';
import { isObject } from '../state/actionSteps';
import { useEditorChrome } from './EditorChromeContext';
import { addTarget } from './useAddByClick';
import { visualComponentName } from './visualIdentity';

interface Props {
    appId: string;
    disabled: boolean;
    add: (type: string, name: string, component?: NewComponent) => boolean;
}

interface DialogProps {
    appId: string;
    add: (name: string, part?: NewComponent) => boolean;
    close: () => void;
    forScreen?: boolean;
    blank?: () => void;
    notice?: string | undefined;
    disabled?: boolean;
}

function availableComponents(definition: AppDefinition | null, t: TranslateFn) {
    if (!isObject(definition?.codeComponents)) return [];
    return Object.keys(definition.codeComponents).flatMap(name => {
        const label = visualComponentName(definition, name, t);
        return label ? [{ name, label }] : [];
    });
}

function useComponentDialog({ appId, add, close, disabled, notice }: DialogProps) {
    const { t } = useTranslation();
    const chrome = useEditorChrome();
    const { definition, streamLock, screenId, selectedNodeId } = useAppEditor();
    const cache = useQueryClient();
    const [label, setLabel] = useState('');
    const [error, setError] = useState<string | null>(null);
    const failed = t('studio_visual.create_error', 'Could not add the component. Check for unsaved changes and try again.');
    const [busy, setBusy] = useState(false);
    const existing = availableComponents(definition, t);
    const duplicate = existing.some(c => c.label.toLowerCase() === label.trim().toLowerCase());
    const blocked = streamLock || busy || !!disabled;
    // A build can finish after a draft replacement or an AI edit. Never restore an older draft over it.
    const revision = useRef(0);
    useLayoutEffect(() => () => { revision.current++; }, [appId, definition, streamLock, screenId, selectedNodeId, disabled, notice]);
    const insert = (name: string, part?: NewComponent) => {
        if (add(name, part)) close();
        else setError(failed);
    };
    const create = async () => {
        if (blocked || !label.trim() || duplicate) return;
        const original = revision.current;
        setBusy(true);
        setError(null);
        try {
            const saved = await chrome?.flush?.();
            if (original !== revision.current || (saved && saved.ok === false)) { setError(failed); return; }
            const result = await createCustomComponent(appId, 'Part' + crypto.randomUUID().replaceAll('-', '').slice(0, 12), label.trim());
            void cache.invalidateQueries({ queryKey: ['app-code', appId] });
            if (original !== revision.current) { setError(failed); return; }
            insert(result.name, result);
        } catch (e) {
            setError(errorBodyRecord(e)?.code === 'studio_compiler_isolation'
                ? t('studio_visual.isolation', 'The server could not safely build this component. Your app is unchanged. Contact the server administrator.')
                : failed);
        } finally {
            setBusy(false);
        }
    };
    return { label, setLabel, error, busy, existing, duplicate, blocked, insert, create };
}

function dialogText(t: TranslateFn, forScreen?: boolean, blank?: () => void) {
    if (!forScreen) return {
        title: t('studio_visual.custom', 'Reusable components'),
        description: t('studio_visual.create_help', 'Start with a heading, add parts on the canvas or describe the behaviour to the assistant.'),
        action: t('studio_visual.create', 'Create and add'),
    };
    if (blank) return {
        title: t('app_studio.screens.add', 'Add screen'),
        description: t('studio_component_ui.add_screen_hint', 'Start blank or fill the screen with a component. You can edit either layout on the canvas.'),
        action: t('studio_component_ui.create_screen', 'Create full screen'),
    };
    return {
        title: t('studio_component_ui.fill_screen', 'Fill screen with a component'),
        description: t('studio_component_ui.fill_hint', 'Choose a component. This screen keeps its name, navigation and access settings.'),
        action: t('studio_component_ui.create_fill', 'Create and fill screen'),
    };
}

export function CustomComponentDialog(props: DialogProps) {
    const { t } = useTranslation();
    const { label, setLabel, error, busy, existing, duplicate, blocked, insert, create } = useComponentDialog(props);
    const { title, description, action } = dialogText(t, props.forScreen, props.blank);
    return (
        <Modal open onClose={() => { if (!busy) props.close(); }} size="sm" title={title} description={description}>
            {props.blank && (
                <div className="mb-3 flex flex-col border-b border-[var(--border-default)] pb-3">
                    <Button icon={PanelsTopLeft} variant="secondary" disabled={blocked} onClick={props.blank}>
                        {t('studio_component_ui.blank', 'Blank screen')}
                    </Button>
                </div>
            )}
            {props.notice ? <p role="status" className="text-sm text-[var(--text-secondary)]">{props.notice}</p> : (
                <form className="flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); void create(); }}>
                    <label className="flex flex-col gap-1 text-sm font-medium">
                        {t('studio_visual.new_name', 'New component name')}
                        <input type="text" value={label} onChange={(e) => setLabel(e.currentTarget.value)} maxLength={80}
                            disabled={blocked} className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-primary)] px-3 py-2" />
                    </label>
                    {duplicate && <p role="status">{t('studio_visual.duplicate', 'Choose another name or reuse the existing component below.')}</p>}
                    {error && <p role="alert">{error}</p>}
                    <Button type="submit" variant="primary" icon={Plus} busy={busy} disabled={blocked || !label.trim() || duplicate}>
                        {busy ? t('common.saving', 'Saving…') : action}
                    </Button>
                </form>
            )}
            {!props.notice && !!existing.length && (
                <div className="mt-4 flex flex-col gap-1 border-t border-[var(--border-default)] pt-3">
                    <p className="text-sm font-medium">{t('studio_visual.reuse', 'Reuse an existing component')}</p>
                    <p className="mb-1 text-xs text-[var(--text-secondary)]">
                        {t('studio_component_ui.reuse_hint', 'You can connect data and actions here without changing other screens.')}
                    </p>
                    {existing.map(c => <Button key={c.name} size="sm" variant="secondary" disabled={blocked}
                        onClick={() => insert(c.name)}><span className="truncate">{c.label}</span></Button>)}
                </div>
            )}
        </Modal>
    );
}

export default function CustomComponentButton({ appId, add, disabled }: Props) {
    const { t } = useTranslation();
    const { definition, screenId, selectedNodeId } = useAppEditor();
    const [open, setOpen] = useState(false);
    const canAdd = !!addTarget(definition, screenId, selectedNodeId).parentId;
    return (
        <>
            <Button icon={Blocks} size="sm" variant="secondary" disabled={disabled || !canAdd} onClick={() => setOpen(true)}>
                {t('studio_visual.custom', 'Reusable components')}
            </Button>
            {open && <CustomComponentDialog disabled={disabled || !canAdd} add={(name, part) => add('code_component', name, part)}
                appId={appId} close={() => setOpen(false)} />}
        </>
    );
}
