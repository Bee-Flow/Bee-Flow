import type { BrowserStepModule } from '../browserSteps';

const entry: BrowserStepModule = {
    kind: 'pdf_redact_regions',
    run: async (...args) => (await import('../../localFiles/operations')).runFileStep(...args),
};

export default entry;
