import { ShieldCheck, X } from 'lucide-react';
import { useProjectFileContent, useProjectPins, useSetProjectPin, type ProjectItem } from '@/api/queries/projectDiscovery';
import useTranslation from '@/hooks/useTranslation';
import { canEditProject, type WorkspaceTabProps, type OpenThreadTarget } from './types';
import { Card, ErrorText, LoadingRow, SecondaryButton } from './workspaceUi';
import { projectErrorText } from './projectErrorText';

export function itemTab(item: ProjectItem) {
    return ({ chat: 'chats', task: 'tasks', document: 'documents', notebook: 'notebooks', meeting: 'meetings', file: 'knowledge' } as const)[item.type];
}
export function FileContent({ projectId, fileId, onClose }: { projectId: string; fileId: string; onClose: () => void }) {
    const { t } = useTranslation();
    const query = useProjectFileContent(projectId, fileId);
    const download = () => {
        if (!query.data?.available) return;
        const url = URL.createObjectURL(new Blob([query.data.content], { type: 'text/plain;charset=utf-8' }));
        const a = document.createElement('a'); a.href = url; a.download = `${query.data.file.name.replace(/[/\\]/g, '_')}.txt`; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    return <section className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] p-4 space-y-3" aria-label={t('project_content.source_text', 'Text available to AI')}>
        <div className="flex items-center gap-2"><h3 className="font-semibold flex-1 break-all">{(!query.isError && query.data?.file.name) || t('project_content.source_text', 'Text available to AI')}</h3><SecondaryButton onClick={onClose} aria-label={t('project_content.close', 'Close')}><X className="w-4 h-4" /></SecondaryButton></div>
        {query.isPending && <LoadingRow label={t('project_home.loading', 'Loading…')} />}
        {query.isError && <><ErrorText>{projectErrorText(t, query.error)}</ErrorText><SecondaryButton onClick={() => query.refetch()}>{t('project_home.retry', 'Try again')}</SecondaryButton></>}
        {!query.isError && query.data && <>
            <p className="text-xs text-[var(--text-secondary)]">{t('project_content.source_text', 'Text available to AI')} · {query.data.file.status}</p>
            {query.data.file.statusReason && <ErrorText>{query.data.file.statusReason}</ErrorText>}
            {query.data.file.redacted && query.data.available && <p className="m-0 flex items-start gap-1.5 text-xs text-[var(--text-secondary)]" data-testid="file-redacted-note">
                <ShieldCheck className="w-3.5 h-3.5 mt-px shrink-0" aria-hidden="true" />
                {t('project_content.file_redacted_hint', 'Personal data in this file was replaced by placeholders before it was stored, as your organisation’s privacy policy asks. Chats answer from the version with placeholders.')}
            </p>}
            {query.data.available ? <><SecondaryButton onClick={download}>{t('project_content.download_text', 'Download text')}</SecondaryButton><pre className="whitespace-pre-wrap break-words text-sm max-h-[55vh] overflow-auto">{query.data.content}</pre></> : <p className="text-sm">{t('project_content.source_unavailable', 'No processed text is available for this file yet.')}</p>}
        </>}
    </section>;
}
export function ProjectPins({ projectId, onOpenTab, role, onOpenThread }: Pick<WorkspaceTabProps, 'projectId' | 'onOpenTab' | 'role'> & { onOpenThread?: (thread: OpenThreadTarget) => void }) {
    const { t } = useTranslation();
    const query = useProjectPins(projectId);
    const pin = useSetProjectPin(projectId);
    const canPin = canEditProject(role);
    return <Card title={t('project_home.pinned', 'Pinned for everyone')} testId="overview-pins">
        {query.isPending && <LoadingRow label={t('project_home.loading', 'Loading…')} />}
        {(query.error || pin.error) && <ErrorText>{projectErrorText(t, query.error || pin.error)}</ErrorText>}
        {query.data?.items.length === 0 && <p className="m-0 text-[12px] text-[var(--text-tertiary)]">{canPin
            ? t('project_reach.pin.help', 'Pin a team chat, task, meeting or document here from its ⋯ menu, so everyone in the project finds it.')
            : t('project_home.pin_none', 'Nothing is pinned yet.')}</p>}
        {!query.isError && query.data?.items.map(item => <div key={`${item.type}:${item.id}`} className="flex gap-2 items-center -mx-1.5">
            <button type="button" className="flex-1 min-w-0 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-[var(--bg-tertiary)]" onClick={() => item.threadType ? onOpenThread?.({ id: item.id, type: item.threadType, agentId: item.agentId || null }) : onOpenTab?.(itemTab(item), item.id)}>
                <span className="block text-[12.5px] font-medium text-[var(--text-primary)] break-words">{item.title || t('project_home.untitled', 'Untitled')}</span>
                <span className="block text-[11px] text-[var(--text-tertiary)]">{t(`project_home.item.${item.type}`, item.type)}</span>
            </button>
            {canPin && <SecondaryButton disabled={pin.isPending} onClick={() => pin.mutate({ item, pinned: false })} aria-label={t('project_home.unpin', 'Unpin')}><X className="w-3 h-3" /></SecondaryButton>}
        </div>)}
    </Card>;
}
