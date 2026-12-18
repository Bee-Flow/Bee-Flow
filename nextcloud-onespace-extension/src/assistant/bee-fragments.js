// SPDX-License-Identifier: AGPL-3.0-or-later
import {button,node} from '../shell-dom'
import {t} from '../i18n.js'
import {clearViewer,viewerSelection,sameViewer,viewerSurface,shareFragment,sharedFragment,visibleParagraphs} from './bee-viewer.js'
import {officeSurface} from './bee-office.js'
import {isExcel} from './bee-excel.js'
import {contentEditor} from './bee-office-content.js'

const supported=/\.(?:docx|xlsx|pptx|odt|ods|odp|txt|md)$/i
function documentView(owner){
  if(!owner?.screenSupport)return
  const office=officeSurface(owner)
  if(isExcel(office)||contentEditor(office,owner))return
  if(office)return {...office,key:owner.key,app:owner.app,doc:owner.doc,root:office.frame}
  return viewerSurface(owner)
}

// These controls are only for the person using the editor. Reading the
// saved file needs its own click and a local preview, even under Full access.
export function documentFragments({current,changed,notify}){
  const area=node('div','wp-fragments')
  const row=node('div','wp-fragments-actions')
  const select=button(t('Selectie delen'),null,'wp-fragment-select')
  const visible=button(t('Zichtbare tekst delen'),null,'wp-fragment-visible')
  const saved=button(t('Opgeslagen versie bekijken'),null,'wp-fragment-load')
  const remove=button(t('Fragment verwijderen'),null,'wp-fragment-remove')
  const preview=node('div','wp-fragment-preview')
  const title=node('strong')
  const list=node('ol')
  const hint=node('p','wp-fragment-hint')
  const buttons=node('div','wp-share-buttons')
  const cancel=button(t('Annuleren'),null,'wp-fragment-cancel')
  const accept=button(t('Fragment delen'),null,'wp-fragment-accept')
  buttons.append(cancel,accept)
  preview.append(title,list,buttons)
  row.append(select,visible,saved,remove)
  area.append(row,hint,preview)
  area.hidden=preview.hidden=hint.hidden=true
  let view,load,timeout,watching,ready=null
  function discard(){
    clearTimeout(timeout)
    load?.abort()
    load=null
    ready=null
    preview.hidden=hint.hidden=true
    saved.disabled=false
    list.replaceChildren()
  }
  function close(){
    discard()
    watching?.abort()
    watching=null
    if(view)clearViewer(view.doc)
    view=null
    area.hidden=true
  }
  function check(){
    const owner=current()
    return owner&&view&&sameViewer(view,documentView(owner))?owner:null
  }
  function refresh(owner){
    const active=documentView(owner)
    if(!active)return close()
    if(!sameViewer(view,active)){
      close()
      view=active
      if(view.editor){
        watching=new AbortController()
        view.doc.addEventListener('selectionchange',()=>{
          select.hidden=!viewerSelection(view)
          visible.hidden=!select.hidden
        },{signal:watching.signal})
      }
    }
    const item=sharedFragment(view)
    remove.hidden=!item
    saved.hidden=owner.screenOnly||!view.fileId||!supported.test(view.name)||typeof owner.documentExcerpt!=='function'
    if(saved.hidden&&load)discard()
    select.hidden=!view.editor||!viewerSelection(view)
    visible.hidden=!view.editor||!select.hidden
    area.hidden=saved.hidden&&visible.hidden&&select.hidden&&remove.hidden
  }
  // Keep the text selection while moving from the editor to the toolbar.
  select.addEventListener('mousedown',e=>{if(e.isTrusted)e.preventDefault()})
  function use(data){
    const owner=check()
    if(!owner||!data?.items.length)return
    discard()
    const active=view
    shareFragment(view,data,()=>{
      if(active===view){remove.hidden=true;changed()}
    })
    refresh(owner)
    changed()
    notify(t('Dit fragment is drie minuten beschikbaar in deze chat.'))
  }
  function clicked(e,el){
    const r=el.getBoundingClientRect()
    return e.isTrusted&&!area.hidden&&!el.hidden&&!el.disabled&&r.width>0&&r.height>0&&
      el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))
  }
  for(const el of [visible,select])el.addEventListener('click',e=>{
    if(!clicked(e,el)||!check())return
    const excerpt=el===select?viewerSelection(view):visibleParagraphs(view)
    if(excerpt)use(excerpt)
    else notify(t('Selecteer één zichtbare passage zonder links of gevoelige gegevens.'))
  })
  remove.addEventListener('click',e=>{
    const owner=check()
    if(!owner||!e.isTrusted)return
    clearViewer(view.doc)
    refresh(owner)
    changed()
    notify(t('Het fragment is verwijderd.'))
  })
  saved.addEventListener('click',async e=>{
    const owner=check()
    if(!owner||owner.screenOnly||!clicked(e,saved)||load)return
    const ref=load=new AbortController()
    const fresh=()=>ref===load&&check()&&!check().screenOnly
    saved.disabled=true
    hint.hidden=false
    hint.textContent=t('Opgeslagen tekst ophalen…')
    timeout=setTimeout(()=>{if(ref===load)discard()},90000)
    let result
    try{result=await owner.documentExcerpt(view.fileId,view.name,ref.signal)}catch{}
    if(!fresh())return
    if(!Array.isArray(result?.items)||!result.items.length||result.items.length>22||
      result.items.some(text=>typeof text!=='string'||text.length>400)){
      discard()
      notify(t('Geen leesbaar fragment beschikbaar. Probeer een selectie in de editor.'))
      return
    }
    const items=result.items.filter(s=>s.trim()&&!/[<>@]|:\/\/|\b(?:www\.|javascript:|password|wachtwoord|bearer|token|secret|api[ _-]?key)\b|[\p{Cf}]|[a-zA-Z0-9_-]{48,}/iu.test(s))
    if(!items.length){discard();notify(t('Geen tekst om veilig te delen.'));return}
    const truncated=result.truncated||items.length<result.items.length
    title.textContent=truncated?t('Fragment uit de opgeslagen versie'):t('Tekst uit de opgeslagen versie')
    ready={label:title.textContent,items}
    list.replaceChildren(...items.map(text=>node('li','',text)))
    hint.textContent=t('Controleer de tekst voordat je deelt. Recente wijzigingen kunnen ontbreken.')
    preview.hidden=false
  })
  accept.addEventListener('click',e=>{
    if(ready&&clicked(e,accept)&&check()?.screenOnly===false)use(ready)
  })
  cancel.addEventListener('click',discard)
  return {area,refresh,close}
}
