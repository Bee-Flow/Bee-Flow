import { useState, type MouseEvent, SetStateAction, Dispatch } from 'react';
import useTranslation, { TranslateParams } from '../../hooks/useTranslation';
import { useQueryClient } from '@tanstack/react-query';
import { agentVersionsKey, useAgentVersions, type AgentVersionRow } from '../../api/queries/agentVersions';
import { formatRelativeTime } from '../../utils/dateFormatters';
import { Clock, RotateCcw, ChevronDown, ChevronRight, Trash2, Eye } from 'lucide-react';
import { toast } from '../shared/Toast';
import useConfirm from '../shared/useConfirm';
import type { VersionHistoryProps, SnapshotPhaseAgent, SnapshotPhase, VersionPreview } from './VersionHistory.types';
import { apiRequest } from '@/api/typedRequest';
import { CHIP, CHIP_SUCCESS, CHIP_WARNING } from '@/components/shared/adminUi';
import { IconButton } from '@/ui/IconButton';
import { Tag } from '@/ui/Tag';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { ROW_ACTIONS, ROW_TARGET } from './rowTarget';
import { asUtcInstant } from './versionDate';

const NO_VERSIONS: AgentVersionRow[] = [];

/** A field name in the preview of a version. */
const LABEL = 'font-medium text-[var(--ui-text-subtle)]';
/** A prompt in the preview: monospaced, scrolls inside its own box. */
const CODE = cx('overflow-y-auto whitespace-pre-wrap rounded-[var(--ui-radius-sm)] bg-[var(--ui-bg-surface)] font-mono text-[var(--ui-text-muted)]', TEXT_XS);

export default function VersionHistory({ agentId, onRestore }: VersionHistoryProps) {
    const [expanded, setExpanded] = useState(false);
    const queryClient = useQueryClient();
    const versionsQuery = useAgentVersions(agentId, expanded);
    const versions = versionsQuery.data ?? NO_VERSIONS;
    const loading = versionsQuery.isFetching;
    const [previewVersion, setPreviewVersion] = useState<VersionPreview | null>(null);
    const [restoring, setRestoring] = useState<string | null>(null);
    const { confirm, confirmDialog } = useConfirm();
    const { t } = useTranslation();

    const { refetch: loadVersions } = versionsQuery;

    const handleRestore = async (versionId: string, versionNumber: number) => {
        const ok = await confirm({
            title: `Restore to version ${versionNumber}?`,
            description: 'Your current configuration will be saved as a new version.',
            confirmLabel: 'Restore',
        });
        if (!ok) return;
        setRestoring(versionId);
        // A restore that wrote nothing answers 409 `restore_not_applied` (the
        // agent changed hands while it ran). It used to be treated as done:
        // the list reloaded and `onRestore` reloaded the page, which reads as
        // success. Only a 2xx is one.
        const failed = t('notebooks.restore_failed', 'Restore failed. Your content is unchanged — try again.');
        try {
            await apiRequest('POST /versions/{agentId}/{versionId}/restore', { params: { agentId, versionId } });
            await loadVersions();
            if (onRestore) onRestore();
        } catch (err) {
            console.error('[VersionHistory] Restore error:', err);
            toast.error(failed);
        }
        setRestoring(null);
    };

    const handlePreview = async (versionId: string) => {
        if (previewVersion?.id === versionId) {
            setPreviewVersion(null);
            return;
        }
        try {
            const res = await apiRequest('GET /versions/{agentId}/{versionId}', { params: { agentId, versionId } });
            const data = await res.json();
            setPreviewVersion(data);
        } catch (err) {
            console.error('[VersionHistory] Preview error:', err);
        }
    };

    const handleDelete = async (versionId: string, e: MouseEvent<HTMLButtonElement>) => {
        e.stopPropagation();
        if (!(await confirm({ title: 'Delete this version?', confirmLabel: 'Delete', destructive: true }))) return;
        try {
            await apiRequest('DELETE /versions/{agentId}/{versionId}', { params: { agentId, versionId } });
            queryClient.setQueryData<AgentVersionRow[]>(agentVersionsKey(agentId), prev => (prev ?? []).filter(v => v.id !== versionId));
            if (previewVersion?.id === versionId) setPreviewVersion(null);
        } catch (err) {
            console.error('[VersionHistory] Delete error:', err);
            toast.error((err as Error).message);
        }
    };

    // The DB stores timestamps without a TZ suffix; assume UTC by appending 'Z'.
    const formatDate = (dateStr: string | number | Date | null) => formatRelativeTime(asUtcInstant(dateStr));

    const renderSnapshotPreview = (snapshot: VersionPreview | null, versionId: string) => {
        if (!snapshot) return null;
        const s = snapshot.snapshot || snapshot;

        // Basic text fields
        const textFields: { label: string; value: string }[] = [];
        if (s.name) textFields.push({ label: 'Name', value: s.name });
        if (s.description) textFields.push({ label: 'Description', value: s.description });
        if (s.model) textFields.push({ label: 'Model', value: s.model });
        if (s.icon) textFields.push({ label: 'Icon', value: s.icon });
        if (s.type) textFields.push({ label: 'Type', value: s.type });

        // Boolean/toggle fields
        const boolFields: { label: string; value: boolean }[] = [];
        if (s.enabled !== undefined) boolFields.push({ label: 'Enabled', value: s.enabled });
        if (s.workspace_enabled !== undefined) boolFields.push({ label: 'Workspace', value: !!s.workspace_enabled });
        if (s.embed_enabled !== undefined) boolFields.push({ label: 'Embed', value: !!s.embed_enabled });
        if (s.copy_enabled !== undefined) boolFields.push({ label: 'Copy', value: !!s.copy_enabled });
        if (s.threads_enabled !== undefined) boolFields.push({ label: 'Threads', value: !!s.threads_enabled });
        if (s.sandbox_mode !== undefined) boolFields.push({ label: 'Sandbox', value: !!s.sandbox_mode });

        // System prompt
        const sysPrompt = s.system_prompt || s.systemPrompt;

        // Tools
        const tools = s.tools || [];

        // Starter prompts
        const starters = typeof s.starter_prompts === 'string'
            ? (() => { try { return JSON.parse(s.starter_prompts); } catch { return []; } })()
            : (s.starter_prompts || []);

        // Config object
        const config = typeof s.config === 'string'
            ? (() => { try { return JSON.parse(s.config); } catch { return {}; } })()
            : (s.config || {});

        // Phases (legacy, kept for historical snapshot rendering)
        const phases = typeof s.phases === 'string'
            ? (() => { try { return JSON.parse(s.phases); } catch { return []; } })()
            : (s.phases || []);


        const configKeys = Object.keys(config);

        return (
            <div className={cx('mx-2 mb-2 mt-1 max-h-[500px] space-y-3 overflow-y-auto rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] p-3 text-[var(--ui-text-muted)] animate-in fade-in slide-in-from-top-1 duration-200', TEXT_SM)}>
                {/* Basic fields */}
                {textFields.map(f => (
                    <div key={f.label}>
                        <span className={LABEL}>{f.label}:</span>
                        <span className="ml-2 text-[var(--ui-text)]">{f.value}</span>
                    </div>
                ))}

                {/* Boolean toggles */}
                {boolFields.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                        {boolFields.map(f => (
                            <span key={f.label} className={f.value ? CHIP_SUCCESS : CHIP}>
                                {f.label}: {f.value ? 'On' : 'Off'}
                            </span>
                        ))}
                    </div>
                )}

                {/* System Prompt */}
                {sysPrompt && (
                    <div>
                        <span className={cx(LABEL, 'mb-1 block')}>{t('agent.version_history_system_prompt', 'System Prompt:')}</span>
                        <pre className={cx(CODE, 'max-h-32 p-2')}>
                            {sysPrompt.length > 500 ? sysPrompt.substring(0, 500) + '...' : sysPrompt}
                        </pre>
                    </div>
                )}

                {/* Tools */}
                {tools.length > 0 && (
                    <div>
                        <span className={LABEL}>{t('agent.version_history_tools_count', 'Tools ({count}):', { count: tools.length })}</span>
                        <div className="mt-1 flex flex-wrap gap-1">
                            {tools.map((t: string) => <Tag key={t} label={t} />)}
                        </div>
                    </div>
                )}

                {/* Starter Prompts */}
                {starters.length > 0 && (
                    <div>
                        <span className={LABEL}>{t('agent.version_history_starter_prompts_count', 'Starter Prompts ({count}):', { count: starters.length })}</span>
                        <div className="mt-1 space-y-0.5">
                            {starters.map((p: string, i: number) => (
                                <div key={i} className="border-l border-[var(--ui-border)] pl-2 text-[var(--ui-text)]">{p}</div>
                            ))}
                        </div>
                    </div>
                )}

                {/* Config */}
                {configKeys.length > 0 && (
                    <div>
                        <span className={LABEL}>Config:</span>
                        <div className={cx('mt-1 grid grid-cols-2 gap-x-4 gap-y-0.5', TEXT_XS)}>
                            {configKeys.map(k => (
                                <div key={k} className="min-w-0 truncate">
                                    <span>{k}:</span>
                                    <span className="ml-1 text-[var(--ui-text)]">{typeof config[k] === 'object' ? JSON.stringify(config[k]) : String(config[k])}</span>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* Phases (legacy snapshots) */}
                {phases.length > 0 && (
                    <div>
                        <span className={LABEL}>{t('agent.version_history_phases_count', 'Phases ({count}):', { count: phases.length })}</span>
                        <div className="mt-1 space-y-2">
                            {phases.map((phase: SnapshotPhase, pi: number) => (
                                <div key={phase.id || pi} className="rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-2">
                                    <div className="mb-1 flex items-center gap-2">
                                        {phase.icon && <span>{phase.icon}</span>}
                                        <span className="font-medium text-[var(--ui-text)]">{phase.name || `Phase ${pi + 1}`}</span>
                                        {phase.parallel && <span className={CHIP_WARNING}>{t('agent.version_history_parallel', 'parallel')}</span>}
                                    </div>
                                    {phase.description && (
                                        <div className={cx('mb-1', TEXT_XS)}>{phase.description}</div>
                                    )}
                                    {phase.agents && phase.agents.length > 0 && (
                                        <div className={cx('mt-1 space-y-2', TEXT_XS)}>
                                            {phase.agents.map((agent: SnapshotPhaseAgent, ai: number) => (
                                                <div key={ai} className="pl-2 border-l-2 space-y-1" style={{ borderColor: phase.color || 'var(--border-subtle)' }}>
                                                    <div className="flex items-center gap-2">
                                                        <span className="font-medium text-[var(--ui-text)]">{agent.name || agent.role}</span>
                                                        {agent.role && agent.name && <span>({agent.role})</span>}
                                                        {agent.model && <span>{agent.model}</span>}
                                                    </div>
                                                    <div className="flex flex-wrap gap-1.5">
                                                        {agent.temperature !== undefined && <span className={CHIP}>temp: {agent.temperature}</span>}
                                                        {agent.maxTokens !== undefined && <span className={CHIP}>tokens: {agent.maxTokens}</span>}
                                                        {agent.hiveMindAccess && <span className={CHIP_WARNING}>hive: {agent.hiveMindAccess}</span>}
                                                    </div>
                                                    {agent.tools && agent.tools.length > 0 && (
                                                        <div className="flex flex-wrap gap-1">
                                                            {agent.tools.map((t: string) => <Tag key={t} label={`🔧 ${t}`} />)}
                                                        </div>
                                                    )}
                                                    {(agent.system_prompt || agent.systemPrompt) && (() => {
                                                        const prompt = agent.system_prompt || agent.systemPrompt;
                                                        if (!prompt) return null;
                                                        return (
                                                            <pre className={cx(CODE, 'max-h-20 p-1.5')}>{prompt.length > 300 ? prompt.substring(0, 300) + '...' : prompt}</pre>
                                                        );
                                                    })()}
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </div>
        );
    };

    if (!agentId) return null;

    return (
        <section className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)]">
            <VersionHistorySection setExpanded={setExpanded} expanded={expanded} t={t} versions={versions} />

            {expanded && (
                <div className="max-h-[400px] space-y-0.5 overflow-y-auto border-t border-[var(--ui-border)] p-2">
                    {loading && (
                        <p className={cx('m-0 py-4 text-center text-[var(--ui-text-muted)]', TEXT_SM)}>{t('agent.version_history_loading_versions', 'Loading versions...')}</p>
                    )}
                    {!loading && versions.length === 0 && (
                        <p className={cx('m-0 py-4 text-center text-[var(--ui-text-muted)]', TEXT_SM)}>
                            {t('agent.version_history_no_versions_yet_versions_are_created', 'No versions yet. Versions are created automatically when you save changes.')}
                        </p>
                    )}
                    {versions.map((v) => (
                        <div key={v.id}>
                            {/* The ui/ListRow recipe: the version number is the real button (preview) and stretches over the row. */}
                            <div className={cx('group relative flex items-center gap-3 rounded-[var(--ui-radius-md)] px-3 transition-colors', previewVersion?.id === v.id ? 'bg-[var(--ui-bg-selected)]' : 'hover:bg-[var(--ui-bg-subtle)]')}>
                                <Clock aria-hidden="true" className="size-4 shrink-0 text-[var(--ui-text-subtle)]" />
                                <div className="flex min-w-0 flex-1 flex-col py-2">
                                    <div className="flex min-w-0 items-baseline gap-2">
                                        <button type="button" onClick={() => handlePreview(v.id)} aria-expanded={previewVersion?.id === v.id} className={ROW_TARGET}>v{v.version_number}</button>
                                        <span className={cx('shrink-0 text-[var(--ui-text-subtle)]', TEXT_XS)}>{formatDate(v.created_at)}</span>
                                    </div>
                                    {v.change_summary && (
                                        <span className={cx('truncate text-[var(--ui-text-muted)]', TEXT_SM)}>{v.change_summary}</span>
                                    )}
                                </div>

                                {/* Actions */}
                                <div className={ROW_ACTIONS}>
                                    <IconButton icon={Eye} size="sm" onClick={() => handlePreview(v.id)} label={t('agent.version_history_preview', 'Preview')} />
                                    <IconButton
                                        icon={RotateCcw}
                                        size="sm"
                                        onClick={() => handleRestore(v.id, v.version_number)}
                                        disabled={restoring === v.id}
                                        label={t('agent.version_history_restore_this_version', 'Restore this version')}
                                    />
                                    <IconButton icon={Trash2} size="sm" onClick={(e) => handleDelete(v.id, e)} label={t('agent.version_history_delete_version', 'Delete version')} />
                                </div>
                            </div>
                            {previewVersion?.id === v.id && renderSnapshotPreview(previewVersion, v.id)}
                        </div>
                    ))}
                </div>
            )}
            {confirmDialog}
        </section>
    );
}

function VersionHistorySection({ setExpanded, expanded, t, versions }: { setExpanded: Dispatch<SetStateAction<boolean>>; expanded: boolean; t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams | null) => string; versions: { id: string; version_number: number; created_at: string; change_summary: string; }[]; }) {
    return <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
        className={cx('flex w-full items-center gap-2 rounded-[var(--ui-radius-lg)] px-4 py-3 text-left font-medium text-[var(--ui-text)] transition-colors hover:bg-[var(--ui-bg-subtle)]', TEXT_MD, FOCUS_RING)}
    >
        {expanded ? <ChevronDown aria-hidden="true" className="size-4 text-[var(--ui-text-subtle)]" /> : <ChevronRight aria-hidden="true" className="size-4 text-[var(--ui-text-subtle)]" />}
        <Clock aria-hidden="true" className="size-4 text-[var(--ui-text-muted)]" />
        <span>{t('agent.version_history_version_history', 'Version History')}</span>
        {versions.length > 0 && (
            <span className={cx('ml-auto rounded-full bg-[var(--ui-bg-subtle)] px-2 py-0.5 text-[var(--ui-text-muted)]', TEXT_XS)}>
                {versions.length}
            </span>
        )}
    </button>;
}
