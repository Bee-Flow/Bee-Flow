import type { Translate } from '../actionRunner/core';
import { LocalFileError } from './types';
import type { Issue } from './types';

export function issueText(t: Translate, issue?: Issue) {
    switch (issue) {
        case 'access': return t('studio_files.access', 'The browser could not access this file. Save it to a local folder and select that copy.');
        case 'engine': return t('studio_files.engine', 'The PDF reader could not start. Reload the app after saving your work and try again.');
        case 'verification': return t('studio_files.verification', 'The exported PDF could not be verified. Check the masks and any readable barcodes before retrying.');
        case 'locked': return t('studio_files.locked', 'This PDF is password protected. Choose an unlocked copy.');
        case 'large': return t('studio_files.large', 'This exceeds a size limit. Try a smaller file or selection.');
        case 'tooManyPages': return t('studio_files.too_many_pages', 'Choose a PDF with at most 100 pages.');
        case 'expired': return t('studio_files.expired', 'The selection changed or is incomplete. Check your files and try again.');
        case 'render': return t('studio_files.render_error', 'Could not render this page. It cannot be approved.');
        case 'ocr': return t('studio_files.ocr_error', 'Text recognition failed. Inspect the page manually or try again.');
        default: return t('studio_files.invalid', 'Could not read this PDF. Check the file and try again.');
    }
}

export function failureText(t: Translate, error: unknown) {
    if (error instanceof LocalFileError) return issueText(t, error.reason);
    if (error instanceof TypeError || error instanceof RangeError) return t('studio_files.settings_error', 'Check the file settings, search terms and region coordinates.');
    return t('studio_files.export_error', 'Could not finish the file operation. No partial download was saved.');
}
