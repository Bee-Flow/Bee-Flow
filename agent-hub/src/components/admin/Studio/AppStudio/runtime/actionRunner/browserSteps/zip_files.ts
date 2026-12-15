import type { BrowserStepModule } from '../browserSteps';

const entry: BrowserStepModule = {
    kind: 'zip_files',
    run: async (...args) => (await import('../../localFiles/operations')).runFileStep(...args),
};

export default entry;
