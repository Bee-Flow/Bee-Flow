import { Eraser } from 'lucide-react';
import type { ComponentExtension } from '../../componentRegistry.types';
import PdfRedactionEditor from '../../localFiles/PdfRedactionEditor';

const entry: ComponentExtension = {
    Component: PdfRedactionEditor,
    icon: Eraser,
    sample: { props: { workspace: 'files' } },
};

export default entry;
