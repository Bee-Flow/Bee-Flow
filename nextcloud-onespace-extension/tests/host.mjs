// SPDX-License-Identifier: AGPL-3.0-or-later
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'

export const workspace = resolve(process.env.ONESPACE_DIR ||
  fileURLToPath(new URL('../../nextcloud-onespace/', import.meta.url)))
