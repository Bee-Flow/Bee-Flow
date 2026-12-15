import type { BrowserStepModule } from '../browserSteps';

const entry: BrowserStepModule = {
    kind: 'batch_process',
    run: async (...args) => (await import('../../localFiles/operations')).runFileStep(...args),
};

export default entry;
