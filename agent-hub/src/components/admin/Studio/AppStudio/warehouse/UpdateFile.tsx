import { useState } from 'react';
import { FileUp, FileCheck2, TriangleAlert } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { FileReview, FileUpdateInput, SourceView, WarehouseApi } from '@/api/studioWarehouse';
import { Button } from '@/ui/Button';
import { Checkbox } from '@/ui/fields';
import FilePicker from './FilePicker';
import { fileFormatOf } from './sourceWizardModel';
import { refusalText } from './sourcesModel';
import { isLive, useWarehouseChange } from './warehouseQueries';

interface Props {
    appId: string;
    api: WarehouseApi;
    source: SourceView;
    disabled: boolean;
}

interface Proposal { input: FileUpdateInput; result: FileReview }

function Review({ input, result: r }: Proposal) {
    const { t } = useTranslation();
    const Icon = r.compatible ? FileCheck2 : TriangleAlert;
    return (
        <div className="flex flex-col gap-1 text-[var(--text-secondary)]" role="status">
            <strong className="flex items-center gap-2 wrap-anywhere text-sm text-[var(--text-primary)]"><Icon size={16} aria-hidden />{input.fileName}</strong>
            <p>{t('studio_workspace.checkedRows', 'Checked {read} rows · {accepted} valid · {rejected} rejected', { read: r.read, accepted: r.accepted, rejected: r.rejected })}</p>
            {r.more ? <p>{t('studio_workspace.fileSample', 'These counts cover a sample of the new file.')}</p> : null}
            <p className="wrap-anywhere">{t('studio_workspace.loadKeys', 'Matching key · {keys}', { keys: r.keys.join(', ') })}</p>
            {r.missing.length ? <p className="wrap-anywhere text-[var(--studio-amber)]">{t('studio_workspace.missingKeys', 'Missing columns · {keys}', { keys: r.missing.join(', ') })}</p> : null}
            {r.duplicates ? <p>{t('studio_workspace.repeatedRows', '{n} rows reuse an earlier key.', { n: r.duplicates })}</p> : null}
            {r.extra ? <p>{t('studio_workspace.extraColumns', 'Extra columns ignored · {n}', { n: r.extra })}</p> : null}
            {r.reconciles ? <p>{t('studio_workspace.fileDeletes', 'The next load will mark rows missing from this file as deleted.')}</p> : null}
            {!r.compatible ? <strong>{t('studio_workspace.fileMismatch', 'Choose a file with the same columns and at least one valid row.')}</strong> : null}
        </div>
    );
}

function useFileReview({ appId, api, source }: Props) {
    const { t } = useTranslation();
    const [proposal, setProposal] = useState<Proposal | null>(null);
    const [error, setError] = useState('');
    const [reading, setReading] = useState(false);
    const save = useWarehouseChange(appId, (body: FileUpdateInput) => api.updateFile(appId, source.id, body));
    const reset = () => { setProposal(null); setError(''); save.reset(); };
    const upload = async (file: File) => {
        reset();
        const format = fileFormatOf(file.name);
        if (!file.size || !format) {
            setError(t('studio_workspace.badFile', 'Choose a non-empty CSV, Excel, OpenDocument or JSON file.'));
            return;
        }
        setReading(true);
        try {
            const { id } = await api.uploadFile(appId, file);
            const input: FileUpdateInput = { action: 'review', attachmentId: id, fileName: file.name, format };
            const result = await api.updateFile(appId, source.id, input);
            setProposal({ input, result });
        } catch (e) {
            setError(refusalText(e, t));
        } finally {
            setReading(false);
        }
    };
    const apply = () => {
        if (!proposal?.result.compatible) return;
        save.mutate({ ...proposal.input, action: 'save', expectedVersion: proposal.result.version }, {
            onError: (e) => { setProposal(null); setError(refusalText(e, t)); },
        });
    };
    return { proposal, upload, reading, reset, apply, error, saving: save.isPending, saved: save.isSuccess };
}

export default function UpdateFile(props: Props) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const f = useFileReview(props);
    const busy = props.disabled || isLive(props.source.lastRun) || f.reading || f.saving;
    if (!open || f.saved) return (
        <div className="flex flex-wrap items-center gap-2 text-sm">
            <Button icon={FileUp} disabled={busy} onClick={() => { f.reset(); setOpen(true); }}>{t('studio_workspace.replaceFile', 'Update source file')}</Button>
            {f.saved ? <span role="status">{t('studio_workspace.fileSaved', 'File saved. Confirm the source if needed, then select Load now.')}</span> : null}
        </div>
    );
    return <ReviewPanel f={f} onCancel={() => setOpen(false)} busy={busy} />;
}

function ReviewPanel({ f, busy, onCancel }: { f: ReturnType<typeof useFileReview>; busy: boolean; onCancel: () => void }) {
    const { t } = useTranslation();
    const [accepted, setAccepted] = useState(false);
    const r = f.proposal?.result;
    const warning = !!r && (r.reconciles || r.rejected > 0 || r.duplicates > 0);
    return (
        <section className="flex flex-col gap-3 rounded-lg border border-[var(--ui-border)] p-3 text-xs" data-testid="source-file-update">
            <p>{t('studio_workspace.checkFile', 'Check the new file against the existing table. Sheet, header, types and data model stay the same. Saving changes the file for the next load.')}</p>
            <FilePicker onFile={(file) => { setAccepted(false); return f.upload(file); }} busy={busy} />
            {f.reading ? <p role="status">{t('studio_workspace.readingFile', 'Checking the file…')}</p> : null}
            {f.proposal ? <Review {...f.proposal} /> : null}
            {f.error ? <p role="alert">{f.error}</p> : null}
            {warning && r?.compatible ? <label className="flex items-center gap-2">
                <Checkbox checked={accepted} disabled={busy} onChange={(e) => setAccepted(e.target.checked)} />
                {t('studio_workspace.fileUnderstood', 'I have checked the warnings for the next load.')}
            </label> : null}
            <div className="flex gap-2">
                <Button variant="primary" size="sm" busy={f.saving} disabled={busy || !r?.compatible || (warning && !accepted)} onClick={f.apply}>{t('studio_workspace.saveFile', 'Use this file')}</Button>
                <Button variant="ghost" size="sm" disabled={busy} onClick={onCancel}>{t('studio_warehouse.create.cancel', 'Cancel')}</Button>
            </div>
        </section>
    );
}
