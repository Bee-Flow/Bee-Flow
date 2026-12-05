/**
 * Differential test: the web's voiceprintPassages.ts and this port must give
 * the same text. When this fails the web side changed: update the port.
 */

import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

import { passageFor } from './passage';

const WEB = path.resolve(__dirname, '../../../../../agent-hub/src/pages/settings/voiceprintPassages.ts');

function loadWeb(): (locale?: string | null) => string[] {
    const plain = ts.transpileModule(fs.readFileSync(WEB, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const body = plain.replace(/^export /gm, '');
    return new Function(`${body}\nreturn passageFor;`)() as (locale?: string | null) => string[];
}

const web = loadWeb();

describe('voice profile passage, lockstep with the web', () => {
    it.each(['nl', 'en', 'nl-NL', 'EN', 'de', '', null, undefined])('locale %p', (locale) => {
        expect(passageFor(locale)).toEqual(web(locale));
    });
});
