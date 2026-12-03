// One screen on how fields are written in a Word template: a field, repeating rows and text that shows only when it
// applies, each with an example built from words in the reader's language (the tags are what docxtemplater reads).

import useTranslation from '@/hooks/useTranslation';
import { Dialog } from '@/ui/Dialog';
import { cx, TEXT_SM } from '@/ui/cx';

const tag = (name: string) => `{{${name}}}`;
const CODE = cx('block overflow-x-auto whitespace-pre-wrap break-words rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-3 py-2 font-mono text-[var(--ui-text)]', TEXT_SM);

/** The example tags of the help, from words in the reader's language. */
export function useFieldExamples() {
    const { t } = useTranslation();
    const client = t('documents_templates.help.ex_client', 'client');
    const lines = t('documents_templates.help.ex_lines', 'lines');
    const discount = t('documents_templates.help.ex_discount', 'discount');
    return {
        field: `${tag(client)}    ${tag(`${client}: ${t('documents_templates.help.ex_client_help', "the client's name")}`)}`,
        list: `${tag(`#${lines}`)}\n${tag(t('documents_templates.help.ex_description', 'description'))} – ${tag(t('documents_templates.help.ex_amount', 'amount'))}\n${tag(`/${lines}`)}`,
        condition: `${tag(`#${discount}`)}${t('documents_templates.help.ex_discount_yes', 'You get 10% off.')}${tag(`/${discount}`)}\n${tag(`^${discount}`)}${t('documents_templates.help.ex_discount_no', 'No discount this time.')}${tag(`/${discount}`)}`,
        short: tag(client),
    };
}

function Part({ title, text, example }: { title: string; text: string; example: string }) {
    return (
        <section className="flex flex-col gap-1.5">
            <h3 className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_SM)}>{title}</h3>
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{text}</p>
            <code className={CODE}>{example}</code>
        </section>
    );
}

export default function WordFieldsHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
    const { t } = useTranslation();
    const ex = useFieldExamples();
    return (
        <Dialog open={open} onClose={onClose} title={t('documents_templates.help.title', 'Fields in a Word template')}
            description={t('documents_templates.help.intro', 'Type these in your Word document, where the text should come. Bee Flow fills them in and leaves the rest of the file as it is.')}
            cancelLabel={t('ui_kit.close', 'Close')}>
            <div className="flex flex-col gap-4" data-testid="word-fields-help">
                <Part title={t('documents_templates.help.field_title', 'A field')} example={ex.field}
                    text={t('documents_templates.help.field_text', 'Two curly brackets around a name. After a colon you can say what belongs there; the form shows it as the explanation.')} />
                <Part title={t('documents_templates.help.list_title', 'Repeating rows')} example={ex.list}
                    text={t('documents_templates.help.list_text', 'Everything between the opening tag with # and the closing tag with / is repeated for every row. Put the fields of one row in between. In a table, put both tags in the same table row.')} />
                <Part title={t('documents_templates.help.if_title', 'Text only when it applies')} example={ex.condition}
                    text={t('documents_templates.help.if_text', 'The same pair of tags with no fields in between: the text shows only when you tick it in the form. With ^ instead of # it shows when you do not.')} />
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('documents_templates.help.tip', 'Type each tag in one go and do not change its formatting halfway, or Word cuts it into pieces and it is not found.')}</p>
            </div>
        </Dialog>
    );
}
