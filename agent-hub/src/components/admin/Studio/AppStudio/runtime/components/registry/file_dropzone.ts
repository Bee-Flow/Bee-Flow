import { FilePlus2 } from 'lucide-react';
import type { ComponentExtension } from '../../componentRegistry.types';
import FileDropzone from '../../localFiles/FileDropzone';

const entry: ComponentExtension = {
    Component: FileDropzone,
    icon: FilePlus2,
    sample: { props: { workspace: 'files', process: 'review' } },
};

export default entry;
