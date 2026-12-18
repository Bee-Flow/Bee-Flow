// SPDX-License-Identifier: AGPL-3.0-or-later
import {t} from '../i18n.js'
import {mountEditor} from './bee-office-channel.js'

export const isExcel=file=>file?.type==='cell'&&/\.xlsx$/i.test(file.name)
const cell=/^[A-Z]{1,3}[1-9]\d{0,6}$/
const range=/^[A-Z]{1,3}[1-9]\d{0,6}(?::[A-Z]{1,3}[1-9]\d{0,6})?$/

const validCell=value=>typeof value==='string'&&value.length<=10&&cell.test(value)
const validRange=value=>typeof value==='string'&&value.length<=21&&range.test(value)

// Never forward a plug-in message or a file handle to chat. Build a small
// display snapshot, with the same exclusions as other OneSpace content.
function decode(data,plain){
  if(!data||!plain(data.sheet,31)||!Number.isSafeInteger(data.index)||data.index<0||
    !Number.isSafeInteger(data.revision)||data.revision<1||!plain(data.active,10)||!validCell(data.active)||
    !plain(data.ref,24)||!Array.isArray(data.values)||data.values.length>20||
    typeof data.partial!=='boolean'||typeof data.busy!=='boolean'||typeof data.canEdit!=='boolean')return null
  const tools=data.tools===2&&Array.isArray(data.tabs)&&data.tabs.length<=20&&validRange(data.extent)
  const tabs=tools?data.tabs.filter(tab=>plain(tab,31)):[]
  const result=tools&&Array.isArray(data.result)&&data.result.length<=24?data.result.filter(line=>plain(line,390)):[]
  return {tools,samples:tools&&data.samples===true,tabs,result,extent:tools?data.extent:'',sheet:data.sheet,index:data.index,ref:data.ref,active:data.active,revision:data.revision,
    values:data.values.filter(value=>plain(value,180)&&/^[A-Z]{1,3}\d{1,7} = /.test(value)),
    partial:data.partial,busy:data.busy,canEdit:data.canEdit&&!data.busy&&validRange(data.ref),
    last:validRange(data.last)?data.last:''}
}

function workbookActions(samples){
  return [
    ['inspect',t('Bereik onderzoeken of totalen berekenen')],
    ['cells',t('Waarden en formules invoeren')],
    ['format',t('Bereik opmaken')],
    ['append',t('Rijen onderaan toevoegen')],
    ...(samples?[['sample',t('Voorbeeldgegevens invoegen in lege cellen')]]:[]),
    ['column',t('Kolom met waarden of formules toevoegen')],
    ['fill',t('Formule doortrekken')],
    ['switch',t('Werkblad openen')],
    ['add',t('Werkblad toevoegen')],
    ['rename',t('Werkblad hernoemen')],
    ['summarize',t('Samenvatting per groep invoegen')],
    ['chart',t('Grafiek invoegen')],
    ['conditional',t('Voorwaardelijke opmaak toevoegen')],
    ['freeze',t('Rijen of kolommen vastzetten')],
    ['width',t('Kolombreedte aanpassen')],
    ['height',t('Rijhoogte aanpassen')],
    ['autofit',t('Kolommen passend maken')],
    ['table',t('Tabel opmaken')],
    ['insert',t('Rijen invoegen')],
    ['delete',t('Rijen verwijderen')],
  ].map(([kind,text])=>[kind,'Excel · '+text,text])
}

function actions({ref,tools,samples}){
  return [
    ['selection',t('Excel · Selectie {ref} direct invullen met één waarde of een tabel', {ref}),t('Selectie {ref} invullen',{ref})],
    ['write',t('Excel · Cel of bereik direct wijzigen, bv. B2=tekst of A1:B2=[["Naam","Aantal"],["Peer",3]]'),t('Cellen wijzigen')],
    ['formula',t('Excel · Formule invoeren, bv. C2=A2*B2 of C7=SUM(C2:C6)'),t('Formule invoeren')],
    ['style',t('Excel · Opmaak, bv. A1:C1=bold,fill #17694D,text #FFFFFF of B2:B9=euro'),t('Celopmaak wijzigen')],
    ['select',t('Excel · Cellen selecteren en tonen, bv. A1:C4'),t('Cellen selecteren en delen')],
    ['clear',t('Excel · Inhoud van cellen wissen, bv. A1:B4'),t('Celinhoud wissen')],
    ...(tools?workbookActions(samples):[]),
  ]
}

function sections(state,enabled,status){
  const extended=state?.tools&&enabled
  const items=state?[extended?state.sheet:t('Werkblad {name}',{name:state.sheet}),t('Selectie {ref}',{ref:state.ref}),
    t('Actieve cel {ref}',{ref:state.active}),...state.values]:[]
  if(state?.partial)items.push(t('Niet alle geselecteerde waarden zijn zichtbaar.'))
  if(state?.last)items.push(t('Laatste actie in het geopende werkblad bevestigd voor {ref}.',{ref:state.last}))
  if(extended)items.push(t('Bereik met gegevens en opmaak {range}',{range:state.extent}))
  items.push(status)
  const sections=[{label:t('Excel-selectie'),items}]
  if(extended&&state.tabs.length)sections.push({label:t('Zichtbare werkbladen'),items:state.tabs})
  if(extended&&state.result.length)sections.push({label:t('Excel-resultaat'),items:state.result})
  return sections
}

export function mountExcel(s,options){
  return mountEditor(s,options,{
    app:'excel',prefix:'xlsx',title:'Excel',decode,sections,
    location:state=>state.ref+' · '+state.sheet,
    target:state=>state.sheet,
    grant:state=>[state.index,state.sheet],
    actions,
    offline:t('Geen verbinding met het werkblad. Sla op en open het opnieuw.'),
    busy:t('Rond de invoer in Excel af'),
  })
}
