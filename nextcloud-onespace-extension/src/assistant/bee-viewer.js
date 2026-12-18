// SPDX-License-Identifier: AGPL-3.0-or-later
import {t} from '../i18n.js'
import {visibleReader} from './bee-native.js'

const roots=['files','photos','office','notes','richdocuments']
const modal='dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]'
const sensitive='[hidden],[inert],[aria-hidden=true],[data-private],[data-sensitive],[data-no-share],[data-secret],[data-lpignore],.draft,.composer,form'
const blocked='input[type=password],[autocomplete*=password i],[autocomplete=one-time-code],[autocomplete^="cc-"]'
const privateText=/[<>@\p{Cc}\p{Cf}]|:\/\/|\b(?:www\.|javascript:|data:|password|wachtwoord|bearer|token|secret|api[ _-]?key|authorization|access[ _-]?key|private[ _-]?key|otp|pincode)|[a-zA-Z0-9_-]{48,}/iu
const shared=new WeakMap()
let serial=0

function shown(el){
  if(!el?.isConnected||el.closest(sensitive))return false
  const rect=el.getBoundingClientRect(),doc=el.ownerDocument
  if(!rect.width||!rect.height)return false
  const x=(Math.max(0,rect.left)+Math.min(doc.defaultView.innerWidth,rect.right))/2
  const y=(Math.max(0,rect.top)+Math.min(doc.defaultView.innerHeight,rect.bottom))/2
  return el.contains(doc.elementFromPoint(x,y))
}

export function viewerSurface(owner){
  if(!owner?.screenSupport||!roots.includes(owner.app))return
  const {doc,app}=owner
  if(!doc?.body||doc.hidden||document.hidden||doc.querySelector('#iframeEditor,#euroofficeFrame,#euroofficeViewerFrame'))return
  const viewer=app==='notes'?null:doc.querySelector('#viewer')
  if(!viewer&&app!=='notes')return
  const root=viewer||doc.querySelector('.app-notes #app-content-vue,#content-vue.app-notes')
  if(!root||root.closest(sensitive)||viewer&&!shown(viewer))return
  const dialog=viewer?.closest(modal)||null
  const other=[...doc.querySelectorAll(modal+','+blocked)].some(el=>el!==dialog&&el.getClientRects().length&&doc.defaultView.getComputedStyle(el).visibility!=='hidden')
  if(other)return
  const editors=Array.from(root.querySelectorAll('.text-editor .ProseMirror, .editor__content .ProseMirror')).filter(shown)
  if(editors.length>1)return
  const editor=editors[0]
  if(!viewer&&!editor)return
  const reader=visibleReader(doc)
  const name=viewer?reader.first(root,'.modal-header__name,.modal-header__title,.viewer__title,.file-title',195):''
  const fileId=viewer&&name&&!name.endsWith('…')&&doc.location.pathname.match(/\/apps\/files\/(?:files|personal)\/([1-9]\d{0,18})\/?$/)?.[1]
  return {root,dialog,editor,name:name||owner.label,fileId,doc,app,key:owner.key,owner}
}

export function sameViewer(a,b){
  return !!a&&!!b&&a.key===b.key&&a.app===b.app&&a.doc===b.doc&&a.root===b.root&&a.editor===b.editor&&a.name===b.name&&a.fileId===b.fileId
}
export function clearViewer(doc){
  const item=shared.get(doc)
  if(!item)return
  shared.delete(doc)
  clearTimeout(item.timer)
  item.observer?.disconnect()
}
function liveItem(view){
  const item=view&&shared.get(view.doc)
  if(!sameViewer(item?.view,view)||item.until<=Date.now()||item.range&&!validRange(view,item.range,item.items[0]))return
  return item
}
function validRange({editor},range,text){
  if(!editor?.contains(range.startContainer)||range.startContainer!==range.endContainer||range.startContainer.nodeType!==3||
    range.collapsed||range.toString()!==text||range.startContainer.parentElement.closest('a,code,pre,blockquote,'+sensitive))return false
  const rects=[...range.getClientRects()]
  return rects.length>0&&rects.every(r=>r.height>0&&r.width>0&&r.left>=0&&r.top>=0&&
    r.right<=editor.ownerDocument.defaultView.innerWidth&&r.bottom<=editor.ownerDocument.defaultView.innerHeight&&
    editor.contains(editor.ownerDocument.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2)))
}
export function viewerSelection(view){
  if(!view?.editor)return
  const selection=view.doc.getSelection()
  if(!selection||selection.rangeCount!==1||selection.isCollapsed)return
  const range=selection.getRangeAt(0)
  const text=range.toString()
  if(!text.trim()||text.length>400||privateText.test(text)||!validRange(view,range,text))return
  return {range:range.cloneRange(),items:[text],label:t('Geselecteerde tekst')}
}
export function visibleParagraphs(view){
  if(!view?.editor||!shown(view.editor))return
  const reader=visibleReader(view.doc,view.editor)
  const items=reader.rows(view.editor,'p,h1,h2,h3,h4,h5,h6',el=>reader.read(el,380))
  if(items.length)return {items:items.slice(0,16),label:t('Zichtbare tekst bij het delen')}
}
export function shareFragment(view,data,changed){
  if(!view||!data?.items.length)return
  clearViewer(view.doc)
  const item={...data,id:++serial,view,until:Date.now()+180000}
  const discard=()=>{
    if(shared.get(view.doc)!==item)return
    clearViewer(view.doc)
    changed()
  }
  if(view.editor){
    item.observer=new MutationObserver(discard)
    item.observer.observe(view.editor,{childList:true,subtree:true,characterData:true})
  }
  item.timer=setTimeout(discard,180000)
  shared.set(view.doc,item)
}
export function sharedFragment(view){
  const item=liveItem(view)
  return item?{label:item.label,items:item.items}:null
}
export function viewerPage(view){
  const {editor,name,app}=view
  const sections=[{label:t('Geopende weergave'),items:[app==='notes'?t('Notitie'):editor?t('Tekstdocument'):t('Bestandsvoorbeeld')]}]
  const fragment=sharedFragment(view)
  if(fragment)sections.push(fragment)
  return {title:name,sections}
}

// Use the editor's undoable input path. Never post raw Markdown, rewrite its
// markup or dispatch Enter. The editor owns versioning and saving to Nextcloud.
function replace(view,range,value,signal,check){
  const {doc,editor}=view
  if(signal?.aborted!==false||!value||value.length>500||privateText.test(value)||!editor?.isContentEditable||
     editor.matches('[aria-readonly=true]')||!sameViewer(view,viewerSurface(view.owner))||!check())return false
  editor.focus({preventScroll:true})
  if(doc.activeElement!==editor||signal.aborted||!check())return false
  const next=doc.getSelection()
  next.removeAllRanges()
  next.addRange(range)
  if(next.rangeCount!==1||!check()||signal.aborted)return false
  const before=editor.textContent
  const applied=doc.execCommand('insertText',false,value)
  return applied&&!signal.aborted&&editor.textContent!==before&&editor.textContent.includes(value)
}
export function viewerActions(view,{add,visible}){
  const {editor,root}=view
  const item=liveItem(view)
  const selected=item?.range
  if(editor?.isContentEditable&&editor.getAttribute('aria-readonly')!=='true'){
    if(selected){
      const target=selected.startContainer.parentElement
      const valid=()=>liveItem(view)===item&&visible(target)
      if(valid())add(target,t('Gedeelde selectie vervangen'),{kind:'fill',binding:'selection/'+item.id,
        operation:'text:replace',mutation:true,run:(value,signal)=>replace(view,selected,value,signal,valid)})
    }
    const last=editor.lastElementChild
    if(last?.matches('p')&&visible(last)&&!last.querySelector('a,img,[contenteditable=false],iframe,code,pre,button,input')){
      const before=last.textContent
      const blank=!before
      const valid=()=>editor.lastElementChild===last&&last.textContent===before&&visible(last)
      const binding=paragraphRevision(last)
      add(last,blank?t('Tekst in de lege laatste alinea invoegen'):t('Tekst aan de laatste alinea toevoegen'),{
        kind:'fill',mutation:true,binding,operation:'text:append',run:(value,signal)=>{
          if(!valid()||binding!==paragraphRevision(last))return false
          const range=view.doc.createRange()
          range.selectNodeContents(last)
          range.collapse(!before)
          return replace(view,range,(!blank&&!/\s$/.test(before)?' ':'')+value,signal,valid)
        },
      })
    }
  }
  if(view.dialog){
    const close=root.querySelector('.modal-header button.header-close')
    if(close&&visible(close))add(close,t('Bestandsvoorbeeld sluiten'),{binding:'viewer/'+view.key})
  }
}

// Opaque local binding. A different last paragraph or an edit always requires
// a new offer. Never copy a paragraph value into a command or a browser store.
const paragraphs=new WeakMap()
function paragraphRevision(el){
  let stamp=paragraphs.get(el)
  if(!stamp){
    stamp={id:++serial}
    const observer=new MutationObserver(()=>{stamp.id=++serial})
    observer.observe(el,{childList:true,subtree:true,characterData:true})
    stamp.observer=observer
    paragraphs.set(el,stamp)
  }
  if(stamp.observer.takeRecords().length)stamp.id=++serial
  return 'paragraph/'+stamp.id
}
