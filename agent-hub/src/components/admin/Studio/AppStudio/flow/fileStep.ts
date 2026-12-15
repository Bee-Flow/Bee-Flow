import type { StepKindModule } from './stepKinds';

export function fileStep(kind: string, icon: StepKindModule['meta']['icon'], label: string, blurb: string, phrase: string): StepKindModule {
    return {
        kind,
        meta: {
            group: 'Data', icon, label, blurb,
            labelKey: 'studio_files.' + kind, blurbKey: 'studio_files.' + kind + '_help',
        },
        phrase: { texts: { [kind]: phrase } },
        newStep: () => ({ kind, workspace: 'files', ...(kind === 'zip_files' ? { resultVar: 'archive' } : {}) }),
        fields: {
            workspace: { label: ['studio_files.workspace', 'File queue'], hint: ['studio_files.workspace_hint', 'Use a shared queue name starting with a letter. Use letters, digits and underscores.'] },
            operation: { label: ['studio_files.operation', 'Queue action'], valueLabelKey: 'studio_files.operation' },
            index: { label: ['studio_files.index', 'File position'], hint: ['studio_files.index_hint', 'The first file is at position 0.'] },
            include: { label: ['studio_files.include', 'Files to include'], valueLabelKey: 'studio_spec_values.downloadMode' },
            language: { label: ['studio_spec_props.language', 'Recognition language'], valueLabelKey: 'studio_spec_values.language' },
            scanMode: { label: ['studio_spec_props.scanMode', 'Text recognition'], valueLabelKey: 'studio_spec_values.scanMode' },
            contacts: { label: ['studio_spec_props.contacts', 'Detect contact details'] },
            regions: { label: ['studio_spec_props.regions', 'Region templates'], hint: ['studio_files.regions_hint', 'Use a list of {x, y, width, height} as fractions from the top left. Optional page starts at 1. Optional anchor limits the region to matching pages.'] },
            terms: { label: ['studio_spec_props.terms', 'Search terms'], hint: ['studio_files.terms_hint', 'Literal search terms separated by commas or new lines.'] },
            shareText: { label: ['studio_files.share', 'Share page text with the app'], hint: ['studio_files.share_hint', 'Requires confirmation. Text and coordinates can be read by subsequent actions, including server steps.'] },
            source: { label: ['studio_files.source', 'Source files'], hint: ['studio_files.source_hint', 'Use Studio file descriptors, a local result handle for download, or leave empty for this queue.'] },
            fileName: { label: ['studio_files.archive_name', 'ZIP file name'] },
            resultVar: { hint: ['studio_files.result_hint', 'Store counts, positions or a temporary file handle. Raw file bytes stay local.'] },
        },
    };
}
