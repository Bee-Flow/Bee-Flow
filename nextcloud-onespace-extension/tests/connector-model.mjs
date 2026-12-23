// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {beeDraft,beeEntry,beeId} from '../src/bee-text.js'
import {editorText} from '../src/assistant/bee-editor-text.js'
import {normalizePage,pageText} from '../src/assistant/bee-page.js'

globalThis.location=new URL('https://cloud.example.test/nc/index.php/apps/onespace/')
const route='/nc/index.php/apps/app_api/embedded/bee_flow/main'
function state(href=route,icon=''){
  return {panel:{id:beeId,provider:'onespace_beeflow'},links:{[beeId]:href},apps:[{id:beeId,app:'app_api',href,icon}]}
}

test('An enabled exact AppAPI entry is required, including subdirectory and index.php setups',()=>{
  const entry=beeEntry(state())
  assert.equal(entry.href,location.origin+route)
  assert.equal(entry.icon,location.origin+'/nc/index.php/apps/app_api/proxy/bee_flow/img/app.svg')
  assert.equal(beeEntry(state(route,'https://external.test/logo.svg')).icon,entry.icon)
  assert.equal(beeEntry(state(route,entry.icon.replace('app.svg','app-dark.svg'))).icon,entry.icon.replace('app.svg','app-dark.svg'))
  for(const s of [
    undefined,null,{}, {...state(),panel:null},{...state(),apps:[]},{...state(),links:{[beeId]:route+'/'}},
    {...state(),apps:[{id:beeId,app:'mail',href:route}]},
    ...['?path=special','#my-chat','/other'].map(s=>state(route+s)),
    state('https://external.test'+route),state('https://someone@cloud.example.test'+route),
  ])assert.equal(beeEntry(s),null)
})

test('Only the supported internal links appear in reviewed action drafts',()=>{
  const draft=(kind,href)=>beeDraft({kind,title:'Review\nAgenda',href})
  assert.match(draft('file','/nc/f/42'),/Review Agenda.*\nhttps:\/\/cloud.example.test\/nc\/f\/42$/)
  assert.match(draft('card','/nc/apps/onespace/#/planner/atlas/kaart/x-3'),/#\/planner\/atlas\/kaart\/x-3$/)
  for(const link of ['https://outside.test/f/42','/nc/f/42?token=bogus','/nc/f/42#hidden','/s/detail','javascript:alert(1)']){
    assert.doesNotMatch(draft('file',link),/https?:|token|javascript|hidden/)
  }
  assert.doesNotMatch(draft('mail','/nc/f/42'),/https?:/)
  assert.equal(draft('other','/nc/f/42'),'')
})

test('The page contains only approved fields and sanitised, bounded plain strings',()=>{
  const safe=normalizePage('home','Start',{
    secret:'omit',endpoint:'https://outside.test',title:'\n\tDocument  A ',
    sections:[{label:'Recent',url:'https://outside.test',items:[
      'One', 'One','\nTwo\t',123,null,{},'<div>html</div>','https://outside.test',
      'www.example.test','alice@example.test','token: demo','password = no','private key: do not copy',
      'A'.repeat(50),'javascript:alert(1)','mailto:guest','\u200b',
    ]}],
  })
  assert.deepEqual(safe,{app:'home',label:'Start',title:'Document A',sections:[{label:'Recent',items:['One','Two']}]})
  assert.match(pageText(safe),/Start · Document A\n\nRecent\n• One\n• Two$/)
  for(const app of ['','../../','unknown?x',null,'x'.repeat(65)]){
    assert.equal(normalizePage(app,'Start',safe),null)
  }
  assert.equal(normalizePage('home','Start',{sections:[]}),null)
  const section=i=>({label:'List',items:Array.from({length:100},(_,j)=>i+' '+j+' '+'🧩 '.repeat(200))})
  const largest=normalizePage('planner','Planner',{sections:Array.from({length:100},(_,i)=>section(i))})
  assert.ok(largest.sections.length<=12)
  assert.equal(new Set(largest.sections.map(s=>s.label)).size,largest.sections.length)
  assert.ok(largest.sections.every(s=>s.items.length<=25&&s.items.every(line=>line.length<=400&&line.isWellFormed())))
  const text=pageText(largest)
  assert.ok(text.length<=7700&&text.isWellFormed())
})

test('Planner and My tasks share the same bounded text checks',()=>{
  assert.equal(editorText('  Week 01  '),'Week 01')
  for(const sample of ['Ｔｏｋｅｎ 1234','Ｃｏｄｅ＠ｅｘａｍｐｌｅ','otp 5555','password = 1','a'.repeat(48),' '.repeat(501)]) {
    assert.equal(editorText(sample,500),'')
  }
  assert.equal(editorText('ﬀ'.repeat(10),12),'')
  assert.equal(editorText('a '.repeat(300),Infinity),'')
  for(const id of ['','not/an/app','a'.repeat(65),'\n','é',null,{}])assert.equal(normalizePage(id,'Test',{sections:[]}),null)
})

test('Native panel requires a matching same-origin Workspace entry and provider',()=>{
  const id='beeflow_link',href='/nc/index.php/apps/beeflow_link/'
  const native={panel:{id,provider:'onespace_beeflow',icon:'/apps/beeflow_link/img/app.svg'},
    apps:[{id,app:id,href}],links:{[id]:href}}
  assert.equal(beeEntry(native).href,location.origin+href)
  assert.equal(beeEntry({...native,apps:[{id,app:'mail',href}]}),null)
  assert.equal(beeEntry({...native,panel:{...native.panel,provider:'other'}}),null)
  assert.equal(beeEntry({...native,panel:{...native.panel,icon:'https://other.invalid/img.svg'}}),null)
  for(const path of [href+'?path=/app',href+'#files=1','https://outside.test'+href,route]){
    assert.equal(beeEntry({...native,apps:[{id,app:id,href:path}],links:{[id]:path}}),null)
  }
})
