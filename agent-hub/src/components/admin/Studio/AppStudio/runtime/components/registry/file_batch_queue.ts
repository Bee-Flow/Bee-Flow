import { Files } from 'lucide-react';
import type { ComponentExtension } from '../../componentRegistry.types';
import FileBatchQueue from '../../localFiles/FileBatchQueue';

const entry: ComponentExtension = {
    Component: FileBatchQueue,
    icon: Files,
    sample: { props: { workspace: 'files' } },
};

export default entry;
