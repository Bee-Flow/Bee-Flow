import { useTranslation } from '@/hooks/useTranslation';
import { cx, TEXT_SM } from '@/ui/cx';
import type { EncryptionTier } from './EncryptionStatus';
import { ENCRYPTION_SURFACES, serverReadAt } from './encryptionSurfaces';

/**
 * Per surface: what is encrypted, under which key, and whether the server can read it, at the chosen level.
 * Plain table, no colour: the words carry the answer.
 */
export default function EncryptionSurfaces({ tier }: { tier: EncryptionTier }) {
    const { t } = useTranslation();
    const label = (id: string) => ({
        chats: t('admin_encryption.surf_chats', 'Chats'),
        documents: t('admin_encryption.surf_documents', 'Documents'),
        projects: t('admin_encryption.surf_projects', 'Project content'),
        apps: t('admin_encryption.surf_apps', 'Studio app data'),
        columns: t('admin_encryption.surf_columns', 'Sensitive columns'),
        files: t('admin_encryption.surf_files', 'Files and attachments'),
        meetings: t('admin_encryption.surf_meetings', 'Meeting audio and transcripts'),
        automations: t('admin_encryption.surf_automations', 'Automation runs'),
        cowork: t('admin_encryption.surf_cowork', 'Cowork'),
        kb: t('admin_encryption.surf_kb', 'Knowledge base'),
    }[id] || id);
    const what = (id: string) => ({
        chats: t('admin_encryption.what_chats', 'Messages, titles and summaries'),
        documents: t('admin_encryption.what_documents', 'The text of documents and their versions'),
        projects: t('admin_encryption.what_projects', 'Notes, files and settings of a project'),
        apps: t('admin_encryption.what_apps', 'Rows, files and cached results of an app'),
        columns: t('admin_encryption.what_columns', 'Columns of a table that you mark as sensitive'),
        files: t('admin_encryption.what_files', 'Uploads, chat attachments, generated images and long extracted texts'),
        meetings: t('admin_encryption.what_meetings', 'The recording, the transcript, and the notes made from it'),
        automations: t('admin_encryption.what_automations', 'The inputs, outputs and files of every step of a run'),
        cowork: t('admin_encryption.what_cowork', 'Prompts, results, reviews and the activity of a run'),
        kb: t('admin_encryption.what_kb', 'Chunks, search index and embeddings of every source'),
    }[id] || id);
    const scope = (id: string) => ({
        chats: t('admin_encryption.scope_chats', 'The conversation, under the person’s key'),
        documents: t('admin_encryption.scope_documents', 'The person or the project that owns it'),
        projects: t('admin_encryption.scope_projects', 'The project'),
        apps: t('admin_encryption.scope_apps', 'The app'),
        columns: t('admin_encryption.scope_columns', 'The app, the person or the organisation that owns the table'),
        files: t('admin_encryption.scope_files', 'The conversation, under the person’s key'),
        meetings: t('admin_encryption.scope_meetings', 'The organisation'),
        automations: t('admin_encryption.scope_automations', 'The automation'),
        cowork: t('admin_encryption.scope_cowork', 'The person who started the run'),
        kb: t('admin_encryption.scope_kb', 'Not encrypted: it has to be searchable'),
    }[id] || id);
    const read = (answer: ReturnType<typeof serverReadAt>) => ({
        plain: t('admin_encryption.read_plain', 'Not encrypted at this level'),
        always: t('admin_encryption.read_always', 'Yes, the server can read it'),
        escrow: t('admin_encryption.read_escrow', 'Only where automations are allowed'),
        no: t('admin_encryption.read_no', 'No'),
    }[answer]);

    return (
        <section className="space-y-2" data-testid="encryption-surfaces">
            <h2 className="text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]">
                {t('admin_encryption.surfaces_title', 'What is encrypted, and who can read it')}
            </h2>
            <p className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('admin_encryption.surfaces_intro', '“Automations allowed” means the server keeps a key for that content, so background work such as automations, apps and transcription can read it. Without it, on Zero-knowledge, only a signed-in member can.')}
            </p>
            <div className="overflow-x-auto">
                <table className={cx('w-full text-left border-collapse', TEXT_SM)}>
                    <thead>
                        <tr className="border-b border-[var(--ui-border)] text-[var(--ui-text-muted)]">
                            <th scope="col" className="py-1.5 pr-3 font-medium">{t('admin_encryption.col_surface', 'Where')}</th>
                            <th scope="col" className="py-1.5 pr-3 font-medium">{t('admin_encryption.col_what', 'What')}</th>
                            <th scope="col" className="py-1.5 pr-3 font-medium">{t('admin_encryption.col_scope', 'Under which key')}</th>
                            <th scope="col" className="py-1.5 font-medium">{t('admin_encryption.col_read', 'Can the server read it?')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {ENCRYPTION_SURFACES.map((s) => (
                            <tr key={s.id} className="border-b border-[var(--ui-border)] align-top" data-testid={`surface-${s.id}`}>
                                <th scope="row" className="py-1.5 pr-3 font-medium text-[var(--ui-text)]">{label(s.id)}</th>
                                <td className="py-1.5 pr-3 text-[var(--ui-text)]">{what(s.id)}</td>
                                <td className="py-1.5 pr-3 text-[var(--ui-text)]">{scope(s.id)}</td>
                                <td className="py-1.5 text-[var(--ui-text)]" data-testid={`surface-read-${s.id}`}>{read(serverReadAt(tier, s))}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </section>
    );
}
