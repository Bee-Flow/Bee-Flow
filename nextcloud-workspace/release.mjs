import { resolve } from 'node:path'

export const releaseDirectory = resolve(import.meta.dirname, 'build')
export const connectorDirectory = resolve(import.meta.dirname, '../nextcloud-connector')
