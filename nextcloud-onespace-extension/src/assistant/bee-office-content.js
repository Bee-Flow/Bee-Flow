// SPDX-License-Identifier: AGPL-3.0-or-later
import {t} from '../i18n.js'
import {mountEditor} from './bee-office-channel.js'

// Older hosts without Nextcloud file access can still offer manual selection.
// Only native editor sessions have a verified document type and editor frame.
export function contentEditor(file,owner){
  if(typeof owner?.documentAccess!=='function'||!file?.frame)return null
  const suffix=typeof file.name==='string'?file.name.slice(-5).toLowerCase():''
  if(file.type==='word'&&suffix==='.docx')return 'word'
  if(file.type==='slide'&&suffix==='.pptx')return 'powerpoint'
  return null
}

function decode(data,plain,slides){
  if(data?.tools!==1||!Number.isSafeInteger(data.revision)||data.revision<1||
    !Number.isSafeInteger(data.count)||data.count<1||data.count>9999999||
    typeof data.canEdit!=='boolean'||typeof data.busy!=='boolean'||typeof data.partial!=='boolean'||
    !Array.isArray(data.values)||data.values.length>18||!Array.isArray(data.result)||data.result.length>22)return null
  const pattern=slides?/^S([1-9]\d{0,6})(?:\.[1-9]\d{0,6})?$/:/^[PT]([1-9]\d{0,6})$/
  const number=ref=>typeof ref==='string'&&Number(pattern.exec(ref)?.[1])
  const position=number(data.ref)
  if(!position||position>data.count||slides&&data.index!==position-1||
    data.last!==''&&(!number(data.last)||number(data.last)>data.count))return null
  const values=data.values.filter(line=>plain(line,180))
  const result=data.result.filter(line=>plain(line,360))
  if(result.join('').length>4200)return null
  return {tools:true,ref:data.ref,last:data.last,count:data.count,index:position-1,revision:data.revision,
    busy:data.busy,canEdit:data.canEdit&&!data.busy,values,result,
    partial:data.partial||values.length!==data.values.length||result.length!==data.result.length}
}

function location(state,slides){
  const n=state.index+1
  if(!slides)return state.ref[0]==='T'?t('Tabel {n}',{n}):t('Alinea {n}',{n})
  const object=state.ref.split('.')[1]
  return object?t('Dia {n} · object {object}',{n,object}):t('Dia {n} van {count}',{n,count:state.count})
}

// The first two items bind the model's target to a specific editor position.
// Keep the result of an explicit query separate from the current selection.
function sections(state,enabled,status,slides){
  const items=state?[state.ref,String(state.count),...state.values]:[]
  if(state?.partial)items.push(t('Niet de hele selectie is beschikbaar.'))
  if(state?.last)items.push(t('Actie bevestigd voor {ref}.',{ref:state.last}))
  items.push(status)
  const list=[{label:slides?t('PowerPoint-selectie'):t('Word-selectie'),items}]
  if(enabled&&state?.result.length)list.push({label:slides?t('PowerPoint-resultaat'):t('Word-resultaat'),items:state.result})
  return list
}

function word(){
  return [
    ['inspect',t('Document onderzoeken')],
    ['select',t('Alinea of tekst selecteren')],
    ['selection',t('Geselecteerde tekst vervangen')],
    ['replace',t('Tekst in een alinea vervangen')],
    ['write',t('Alinea herschrijven')],
    ['insert',t('Alinea invoegen')],
    ['append',t('Tekst onderaan toevoegen')],
    ['style',t('Alineastijl toepassen')],
    ['format',t('Tekst opmaken')],
    ['list',t('Lijst invoegen')],
    ['table',t('Tabel invoegen')],
    ['cells',t('Tabelcellen wijzigen')],
  ]
}
function presentation(){
  return [
    ['inspect',t('Presentatie onderzoeken')],
    ['select',t('Dia of object selecteren')],
    ['selection',t('Geselecteerde tekst vervangen')],
    ['text',t('Tekst in een object wijzigen')],
    ['replace',t('Tekstfragment op een dia vervangen')],
    ['style',t('Object opmaken')],
    ['position',t('Object verplaatsen of schalen')],
    ['arrange',t('Objecten uitlijnen of verdelen')],
    ['cells',t('Tabelcellen wijzigen')],
    ['shape',t('Vorm of tekstvak toevoegen')],
    ['chart',t('Grafiek invoegen')],
    ['table',t('Tabel invoegen')],
    ['background',t('Dia-achtergrond wijzigen')],
    ['add',t('Dia toevoegen')],
  ]
}
export function mountContent(s,options,app){
  const slides=app==='powerpoint'
  const title=slides?'PowerPoint':'Word'
  return mountEditor(s,options,{
    app,title,prefix:slides?'pptx':'docx',
    decode:(data,plain)=>decode(data,plain,slides),
    sections:(state,enabled,status)=>sections(state,enabled,status,slides),
    location:state=>location(state,slides),
    target:state=>state.ref,
    grant:()=>[],
    actions:()=>(slides?presentation():word()).map(([kind,text])=>[kind,title+' · '+text,text]),
    offline:t('Geen verbinding met de editor. Sla op en open het bestand opnieuw.'),
    busy:t('Rond de invoer in Office af'),
  })
}
