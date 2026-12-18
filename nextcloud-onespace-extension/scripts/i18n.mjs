// SPDX-License-Identifier: AGPL-3.0-or-later
import {parse} from '@babel/parser'
import {readFileSync, readdirSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const read = file => readFileSync(join(root,file),'utf8')
const keys = new Set()

function visit(node) {
  if (!node || typeof node !== 'object') return
  if (node.type === 'CallExpression' && node.callee.type === 'Identifier' && node.callee.name === 't') {
    if (node.arguments[0]?.type !== 'StringLiteral') throw Error('Expected a literal translation key')
    keys.add(node.arguments[0].value)
  }
  for (const [field,child] of Object.entries(node)) {
    if (!['loc','comments','leadingComments','trailingComments','extra'].includes(field)) visit(child)
  }
}

for (const name of readdirSync(join(root,'src'),{recursive:true})) {
  if (name.endsWith('.js') && name !== 'i18n.js') visit(parse(read('src/'+name),{sourceType:'module'}))
}
const labels = read('onespace_beeflow/lib/Service/Translations.php').split('$labels = [')[1].split('];')[0]
for (const [,text] of labels.matchAll(/=> '([^']+)'/g)) keys.add(text)

const variables = text => (text.match(/\{[\w]+\}/g)||[]).sort().join(' ')
const dir = 'onespace_beeflow/translations'
for (const name of readdirSync(join(root,dir)).filter(x=>x.endsWith('.json'))) {
  const values = JSON.parse(read(dir+'/'+name))
  const sorted = Object.fromEntries([...keys].sort().map(key=>[key,values[key]||'']))
  if (process.argv[2] === 'sync') writeFileSync(join(root,dir,name),JSON.stringify(sorted,null,2)+'\n')
  else if (Object.keys(values).some(key=>!keys.has(key))) throw Error('Unused translations in '+name)
  for (const [key,value] of Object.entries(sorted)) {
    if (typeof value !== 'string'||!value.trim()||variables(key)!==variables(value)) {
      console.error(name, key)
      process.exitCode = 1
    }
  }
  console.log(name, keys.size, 'panel strings')
}
