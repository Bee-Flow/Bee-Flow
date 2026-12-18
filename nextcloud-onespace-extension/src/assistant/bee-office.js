// SPDX-License-Identifier: AGPL-3.0-or-later
import {t} from '../i18n.js'
import {contentEditor,mountContent} from './bee-office-content.js'
import {isExcel,mountExcel} from './bee-excel.js'

// EuroOffice's Nextcloud integration forwards the user's Smart Picker
// selection to Files. OOXML editors use dedicated plug-ins with scoped channels
// instead. The host never inspects the editor DOM or reads the clipboard.
const sessions=new WeakMap()
const controls=new WeakMap()
const editors={word:'documenteditor',slide:'presentationeditor',cell:'spreadsheeteditor'}
const unsafe=/(?:[<>@]|:\/\/|\b(?:www\.|mailto:|data:|javascript:|blob:|file:|tel:)|(?:^|\s)\/\/|[\p{Cf}\u2028\u2029\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]|\b(?:password|wachtwoord|bearer|api[ _-]?key|token|secret|authorization|access[ _-]?key|private[ _-]?key)\b(?:\s*[:=]|\s+\S)|\b(?:sk[-_]|ghp_|AKIA)[a-zA-Z0-9_-]{12}|[a-zA-Z0-9_-]{48})/iu
let sequence=0

function plain(text,max,sheet=false){
  if(typeof text!=='string'||text.length>max||text.length>3000||!text.trim())return false
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- Static tokens and a single whitespace run per branch. Selection is capped at 3000.
  const normalized=text.normalize('NFKC')
  if(normalized.length>max||unsafe.test(normalized))return false
  return !sheet||!/(?:^\s*[+\-@]|[=\r\n\t])/u.test(normalized)
}

function shown(frame){
  if(!frame?.isConnected||frame.closest('[hidden],[inert],[aria-hidden=true]'))return false
  const doc=frame.ownerDocument
  const {left,top,width,height}=frame.getBoundingClientRect()
  if(doc.hidden||width<80||height<80||doc.elementFromPoint(left+width/2,top+height/2)!==frame)return false
  for(let el=frame;el;el=el.parentElement){
    const css=doc.defaultView.getComputedStyle(el)
    if(css.visibility!=='visible'||Number(css.opacity)<.15||css.contentVisibility==='hidden')return false
  }
  return true
}

function inspect(owner){
  try{
    const {app,doc}=owner
    const win=doc.defaultView
    if(!['files','office','eurooffice'].includes(app)||document.hidden||win.location.origin!==location.origin)return null
    if(win!==window&&(!win.frameElement?.matches('#wp-stage > iframe.wp-app-pane.wp-shown[data-wp-pane]')||!shown(win.frameElement)))return null
    const frame=doc.querySelector('iframe#euroofficeFrame')
    if(!shown(frame))return null
    const wrapper=frame.contentDocument
    const bridge=frame.contentWindow
    if(!wrapper||bridge.location.origin!==location.origin)return null
    const office=bridge.OCA?.Eurooffice
    const uid=win.OC?.getCurrentUser?.()?.uid
    if(office?.AppName!=='eurooffice'||!office.inframe||office.currentWindow!==win||
      office.inviewer||office.shareToken||office.directToken||office.template||
      !uid||office.currentUser?.uid!==uid||!office.docEditor)return null
    const fileId=String(office.fileId)
    if(!/^[1-9]\d{0,18}$/.test(fileId)||!bridge.location.pathname.endsWith('/apps/eurooffice/'+fileId))return null
    const type=office.documentType
    const name=office.filePath?.split('/').pop()
    if(!Object.hasOwn(editors,type)||!plain(name,200)||name.includes('\\'))return null
    const editor=wrapper.querySelector('#app > iframe')
    if(!shown(editor))return null
    const url=new URL(editor.src)
    if(!/^https?:$/.test(url.protocol)||!url.pathname.endsWith('/web-apps/apps/'+editors[type]+'/main/index.html')||
      ![...wrapper.scripts].some(s=>{
        if(!s.src)return false
        const src=new URL(s.src)
        return src.origin===url.origin&&src.pathname.endsWith('/web-apps/apps/api/documents/api.js')
      }))return null
    const writable=!office.readOnly&&office.isEdit!==false&&!url.searchParams.has('readonly')&&
      !url.searchParams.has('readOnly')&&url.searchParams.getAll('mode').every(mode=>mode==='edit')
    return {frame,fileId,type,name,editor,wrapper,uid,api:office.docEditor,origin:url.origin,writable}
  }catch{return null}
}

export function officeSurface(owner){
  const found=inspect(owner)
  if(!found)return null
  const {frame,fileId,type,name}=found
  return {frame,fileId,type,name}
}

function same(s,found){
  return found&&['frame','fileId','type','name','editor','wrapper','uid','origin','api','writable'].every(key=>found[key]===s[key])
}
function live(s){
  return sessions.get(s.doc)===s&&s.container.isConnected&&s.container.matches('#wp-bee-panel #wp-bee-office')&&
    !s.container.closest('[hidden],[inert],[aria-hidden=true]')&&same(s,inspect(s.owner))
}
function writable(s){
  try{
    const check=s.options.editable
    return s.writable&&(s.type==='cell'||contentEditor(s,s.owner)||typeof s.api.insertPlainText==='function')&&
      (typeof check==='function'?check():check)===true
  }catch{return false}
}

function resetInput(s){
  s.manual=false
  s.prepared=''
  s.input.value=''
  s.input.readOnly=false
}

function draw(s,message){
  const waiting=!!s.pending
  const selected=!!s.selection
  const edit=selected&&writable(s)
  if(!edit&&s.manual)resetInput(s)
  s.select.hidden=waiting||s.manual
  s.remove.hidden=!selected||waiting||s.manual
  s.replace.hidden=!edit||waiting||s.manual
  s.cancel.hidden=!waiting&&!s.manual
  s.cancel.disabled=!!s.pending?.sent
  const cancel=s.prepared?t('Sluiten'):t('Annuleren')
  if(s.cancel.textContent!==cancel)s.cancel.textContent=cancel
  s.input.hidden=!s.manual
  s.input.readOnly=!!s.prepared
  s.apply.hidden=!s.manual||!!s.prepared
  s.copy.hidden=!s.prepared
  if(message!==undefined)s.hint.textContent=message
}
function clear(s){
  clearTimeout(s.expiry)
  s.selection=''
  resetInput(s)
  s.key=++sequence
}
function stop(s,ok,message){
  const step=s.pending
  if(!step)return
  releasePicker(step)
  s.pending=null
  clearTimeout(step.timer)
  step.signal?.removeEventListener('abort',step.abort)
  if(step.restore){
    try{s.api.setAssistantAvailable(false)}catch{}
  }
  if(step.sent)clear(s)
  step.resolve(ok)
  if(sessions.get(s.doc)===s){
    draw(s,message)
    if(message)s.options.notify?.(message)
    if(!step.signal)s.options.changed?.()
  }
}

function start(s,value,signal){
  if(signal?.aborted||s.pending||s.manual||!live(s))return false
  const replace=value!==undefined
  if(replace&&(!s.selection||!writable(s)||!plain(value,500,s.type==='cell')||
    /[\r\n\t]/.test(value)||s.selection.trim()===value.trim()))return false
  // A spreadsheet can acknowledge insertPlainText while only updating a
  // local cell draft. Never report a cell edit. Prepare a visible suggestion
  // and leave both copying and pasting to the user.
  if(replace&&s.type==='cell'){
    s.key=++sequence
    s.manual=true
    s.prepared=value
    s.input.value=value
    draw(s,t('Voorstel klaar. Kopieer de tekst en plak deze in de gewenste cel.'))
    if(!signal)s.options.changed?.()
    return true
  }
  return new Promise(resolve=>{
    const abort=()=>stop(s,false,t('Selectie geannuleerd.'))
    const step={signal,abort,resolve,value,replace}
    s.pending=step
    signal?.addEventListener('abort',abort,{once:true})
    step.timer=setTimeout(abort,40000)
    try{
      const enabled=s.frame.contentWindow.OCP?.InitialState?.loadState?.('eurooffice','assistant-enabled',false)
      if(!enabled&&typeof s.api.setAssistantAvailable==='function'){
        s.api.setAssistantAvailable(true)
        step.restore=true
      }
    }catch{return abort()}
    const how=s.type==='cell'
      ?t('Druk in de cel op F2 en selecteer de tekst. Kies Invoegen → Smart Picker.')
      :t('Selecteer tekst in de editor en kies Invoegen → Smart Picker.')
    const prompt=replace?t('Bevestig de vervanging door “{text}” met dezelfde selectie en Invoegen → Smart Picker. De opmaak kan veranderen.',{text:value}):how
    draw(s,prompt)
  })
}

// The editor cannot report a stable selection ID. Obtain a second, identical
// selection at the actual insertion point and send only literal text there.
function accept(s,step,text){
  if(step.replace&&(text!==s.selection||!writable(s))){
    clear(s)
    return stop(s,false,t('De selectie of het schrijfrecht is gewijzigd.'))
  }
  if(!text.trim())return stop(s,false,t('Er is geen tekst geselecteerd.'))
  if(!plain(text,3000,s.type==='cell'))return stop(s,false,t('Kies een korte tekst zonder links of gevoelige gegevens.'))
  if(step.replace){
    step.sent=true
    clearTimeout(step.timer)
    draw(s,t('Wachten op bevestiging van Office…'))
    step.timer=setTimeout(()=>stop(s,false,t('Controleer de tekst in Office. Er is geen bevestiging ontvangen.')),4500)
    try{s.api.insertPlainText(step.value)}catch{stop(s,false,t('Office kon de tekst niet invoegen.'))}
    return
  }
  clear(s)
  s.selection=text
  s.expiry=setTimeout(()=>{
    if(!live(s))return closeOffice(s.doc)
    clear(s)
    stop(s,false,'')
    draw(s,t('De gedeelde selectie is verlopen.'))
    s.options.changed?.()
  },180000)
  stop(s,true,t('Selectie gedeeld.'))
}

// Files' own listener can run before ours. Reserve EuroOffice's single
// picker slot only between a verified toolbar event and its immediate local
// relay. No handlers, client configuration or other picker events change.
function releasePicker(step){
  const picker=step.picker
  if(!picker)return
  step.picker=null
  clearTimeout(picker.timer)
  if(picker.host?.showSmartPicker===true){
    if(picker.own)picker.host.showSmartPicker=picker.before
    else delete picker.host.showSmartPicker
  }
}

function onEditor(s,e){
  if(!e.isTrusted||e.source!==s.editor.contentWindow||e.origin!==s.origin)return
  const step=s.pending
  if(!step&&!s.selection)return
  let data=e.data
  if(typeof data==='string'){
    if(data.length>50000)return
    try{data=JSON.parse(data)}catch{return}
  }
  if(data?.event==='onRequestSmartPicker'&&step&&!step.sent&&data.data?.source==='toolbar'&&
      typeof data.data.selectedText==='string'&&live(s)){
    if(step.picker)return
    const host=s.doc.defaultView.OCA?.Eurooffice
    if(host?.showSmartPicker)return stop(s,false,t('Selectie geannuleerd.'))
    const picker={text:data.data.selectedText,at:performance.now()}
    if(typeof host?.onSmartPickerRequest==='function'){
      picker.host=host
      picker.before=host.showSmartPicker
      picker.own=Object.hasOwn(host,'showSmartPicker')
      try{host.showSmartPicker=true}catch{return stop(s,false,t('Selectie geannuleerd.'))}
    }
    step.picker=picker
    picker.timer=setTimeout(()=>releasePicker(step),1200)
  }
  if(data?.event==='onError'&&step)stop(s,false,t('Office kon de actie niet uitvoeren.'))
  if(data?.event!=='onDocumentStateChange'||data.data!==true)return
  if(!live(s))return closeOffice(s.doc)
  if(step?.sent)return stop(s,true,t('Tekst gewijzigd in Office.'))
  if(s.selection){
    clear(s)
    if(step)stop(s,false,t('De tekst in Office is gewijzigd.'))
    else{
      draw(s,t('De tekst in Office is gewijzigd.'))
      s.options.changed?.()
    }
  }
}

function onForward(s,e){
  const step=s.pending
  if(!step?.picker||step.sent||!e.isTrusted||e.source!==s.frame.contentWindow||e.origin!==location.origin||
    e.data?.method!=='editorRequestSmartPicker'||e.data.param?.source!=='toolbar'||
    e.data.param.selectedText!==step.picker.text||performance.now()-step.picker.at>1200||!live(s))return
  // Only consume the one matching relay. Regular Smart Picker requests and
  // every other Nextcloud event continue to the installed integration.
  e.stopImmediatePropagation()
  releasePicker(step)
  accept(s,step,e.data.param.selectedText)
}

export function closeOffice(doc){
  const s=sessions.get(doc)
  if(!s)return
  sessions.delete(doc)
  s.listeners.abort()
  if(!s.channel){
    stop(s,false,'')
    clear(s)
  }
  s.container.replaceChildren()
}

export function isOfficeControl(element){
  const item=controls.get(element)
  const s=item?.session
  if(s?.channel)return element===s.channel.output&&s.channel.ready()
  return !!s&&element.textContent===item.label&&s.container.contains(element)&&!element.hidden&&!element.disabled&&
    !s.manual&&!s.pending&&live(s)&&(element===s.select||element===s.replace&&!!s.selection&&writable(s))
}

export function officePage(owner){
  const s=sessions.get(owner.doc)
  if(s?.channel&&s.owner.app===owner.app&&live(s))return s.channel.page()
  if(!s?.selection||s.owner.app!==owner.app||!live(s))return null
  let text=s.selection.replace(/\s+/gu,' ').trim()
  const items=[]
  while(text){
    let end=Math.min(text.length,400)
    if(end<text.length){
      const space=text.lastIndexOf(' ',end)
      if(space>200)end=space
      if(/[\uD800-\uDBFF]/.test(text[end-1]))end--
    }
    items.push(text.slice(0,end))
    text=text.slice(end).trimStart()
  }
  return {sections:[{label:t('Gedeelde selectie uit Office'),items}]}
}

export function officeActions(owner,{add,visible}){
  const s=sessions.get(owner.doc)
  if(!s||s.owner.app!==owner.app||!live(s))return
  if(s.channel)return s.channel.actions({add,visible})
  for(const element of [s.select,s.replace]){
    if(!isOfficeControl(element)||!visible(element))continue
    const key=s.key
    const fill=element===s.replace
    add(element,element.textContent,{kind:fill?'fill':'activate',mutation:true,binding:'office-'+key,
      run:async(value,signal)=>{
        if(key!==s.key||!isOfficeControl(element)||!visible(element)||fill&&typeof value!=='string')return false
        return start(s,fill?value:undefined,signal)
      }})
  }
}

export function mountOffice(owner,container,options={}){
  const doc=owner.doc
  const previous=sessions.get(doc)
  const found=inspect(owner)
  if(previous&&previous.container===container&&same(previous,found)){
    previous.options=options
    previous.owner=owner
    if(previous.channel)previous.channel.refresh()
    else draw(previous)
    return true
  }
  closeOffice(doc)
  if(!found||!container?.isConnected||!container.matches('#wp-bee-panel #wp-bee-office'))return false
  const s={...found,owner,doc,container,options,key:++sequence,listeners:new AbortController()}
  sessions.set(doc,s)
  const {signal}=s.listeners
  const close=()=>closeOffice(doc)
  const reload=()=>{close();s.options.changed?.()}
  for(const target of [window,doc.defaultView,s.frame.contentWindow])target.addEventListener('pagehide',close,{signal})
  document.addEventListener('visibilitychange',()=>{if(document.hidden)close()},{signal})
  s.editor.addEventListener('load',reload,{signal})
  s.frame.addEventListener('load',reload,{signal})
  const app=contentEditor(s,owner)
  if(app||isExcel(s)){
    const access={live:()=>live(s),writable:()=>writable(s),plain}
    s.channel=app?mountContent(s,access,app):mountExcel(s,access)
    controls.set(s.channel.output,{session:s})
    return true
  }
  const row=document.createElement('div')
  row.className='wp-share-buttons'
  const button=(key,label,click)=>{
    const el=document.createElement('button')
    el.type='button'
    el.textContent=label
    el.dataset.wpOffice=key
    el.addEventListener('click',event=>{if(event.isTrusted&&live(s))click()},{signal})
    row.append(el)
    return el
  }
  s.hint=document.createElement('p')
  s.hint.className='wp-share-hint'
  s.hint.setAttribute('role','status')
  s.input=document.createElement('input')
  s.input.type='text'
  s.input.autocomplete='off'
  s.input.maxLength=500
  s.input.placeholder=t('Vervangende tekst')
  s.input.setAttribute('aria-label',s.input.placeholder)
  s.select=button('selection',t('Selectie uit Office delen'),()=>start(s))
  s.replace=button('replace',s.type==='cell'?t('Tekst voor deze cel voorbereiden'):t('Gedeelde tekst vervangen'),()=>{
    if(!writable(s))return
    s.manual=true
    draw(s,'')
    s.input.focus()
  })
  for(const el of [s.select,s.replace])controls.set(el,{session:s,label:el.textContent})
  s.remove=button('remove',t('Selectie vergeten'),()=>{
    clear(s)
    draw(s,'')
    s.options.changed?.()
  })
  s.apply=button('apply',s.type==='cell'?t('Voorstel maken'):t('In Office bevestigen'),()=>{
    const value=s.input.value
    if(!writable(s)||!plain(value,500,s.type==='cell')||s.selection.trim()===value.trim()){
      return draw(s,t('Kies een andere tekst zonder links of gevoelige gegevens.'))
    }
    s.input.value=''
    s.manual=false
    start(s,value)
  })
  // This button is intentionally absent from controls. A host action can
  // neither change the clipboard nor read its contents.
  s.copy=button('copy',t('Tekst kopiëren'),async()=>{
    if(!s.prepared||!writable(s)||navigator.userActivation?.isActive===false)return
    const text=s.prepared
    try{
      await navigator.clipboard.writeText(text)
      if(s.prepared===text&&live(s))draw(s,t('Gekopieerd. Selecteer de cel, plak de tekst en druk op Enter.'))
    }catch{
      if(s.prepared!==text||!live(s))return
      s.input.focus()
      s.input.select()
      draw(s,t('Kopieer de geselecteerde tekst zelf en plak deze in de cel.'))
    }
  })
  const cancel=()=>{
    if(s.pending&&!s.pending.sent)s.pending.abort()
    else if(s.manual){
      resetInput(s)
      draw(s,'')
      s.options.changed?.()
    }
  }
  s.cancel=button('cancel',t('Annuleren'),cancel)
  container.replaceChildren(s.hint,s.input,row)
  for(const target of [window,doc.defaultView,s.frame.contentWindow]){
    target.addEventListener('keydown',e=>{if(e.key==='Escape')cancel()},{signal,capture:true})
  }
  s.frame.contentWindow.addEventListener('message',e=>onEditor(s,e),{signal,capture:true})
  doc.defaultView.addEventListener('message',e=>onForward(s,e),{signal,capture:true})
  draw(s,'')
  return true
}
