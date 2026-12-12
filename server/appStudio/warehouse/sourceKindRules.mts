/**
 * The connectors that only exist as a source of a raw table (they have no sync block and no address
 * of their own to template): a `file`, a `database` and a `push` source. The validator of the data
 * model (dataModel/connectorValidate.js) asks here for the rules of each kind.
 */

import { databaseConnectorErrors, pushConnectorErrors } from './databaseSourceRules.mts';
import { fileConnectorErrors } from './fileSourceRules.mts';

type Obj = Record<string, unknown>;
type Secrets = (c: Obj, where: string, errors: string[]) => void;

/** The errors of a whole source of one of these kinds. */
export function sourceKindErrors(connector: Obj, where: string, maxNameLen: number, secrets: Secrets): string[] {
    if (connector.kind === 'database') return databaseConnectorErrors(connector, where, maxNameLen, secrets);
    if (connector.kind === 'push') return pushConnectorErrors(connector, where, maxNameLen, secrets);
    return fileConnectorErrors(connector, where, maxNameLen, secrets);
}
