// SPDX-License-Identifier: AGPL-3.0-or-later
import {beeDraft,beeEntry} from '../bee-text'
import {pageSharing,requestId} from './bee-share'
import {t} from '../i18n.js'
import {button,icon,local,node} from '../shell-dom'
import {nativePage} from './bee-native'
import {coworkPanel} from './cowork'
import {documentEditor,documentSource} from './bee-documents'

// AppAPI owns authentication. The embedded application contains the actual
// Hub frame. Recheck both browsing contexts immediately before each exchange.
function getHub(frame,app,user,detaching=false){
  try{
    if(!frame?.isConnected||frame.dataset.onespaceBeeFlow!=='true')return null
    const page=frame.contentWindow
    const doc=page.document
    const url=local(page.location.href)
    const nav=page._nc_initial_state?.get('#initial-state-onespace-navigation')
    if(!url||url.search||url.pathname!==new URL(app.href).pathname||
       doc?.body?.dataset.wpApp!==app.app||!doc.body.classList.contains('wp-pane')||
       nav?.user!==user||beeEntry(nav)?.href!==app.href)return null
    if(app.id==='beeflow_link'){
      const host=doc.getElementById('beeflow-workspace')
      if(url.hash||!host?.dataset.session||!host.querySelector('iframe'))return null
      // Only address the verified same-origin launcher. It checks its own child.
      return page
    }
    const view=doc.querySelector('#content > iframe')
    const src=local(view?.src)
    if(!src||src.search||!/\/(?:apps\/app_api\/proxy\/bee_flow\/index\.html|exapps\/bee_flow\/)$/.test(src.pathname))return null
    const hub=view.contentWindow
    if(hub.location.origin!==location.origin)return null
    // The connector src remains constant. A private chat uses replaceState
    // with /app or /app/d/<conversation id>. Other Hub screens can only detach.
    if(!detaching&&(hub.location.search||
       (hub.location.pathname!==src.pathname&&!/^\/app(?:\/d\/(?:[a-zA-Z0-9_-]{1,8}|[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}))?$/.test(hub.location.pathname))))return null
    return hub
  }catch{return null}
}

export function connectBee(state,surface,onRestore,documentRequest){
  const app=beeEntry(state)
  const tools=document.querySelector('#header .header-end')
  if(!app||!tools||window.top!==window)return null
  const beeId=app.id
  const mark=()=>{
    const img=node('img','wp-assistant-logo')
    img.alt=''
    img.src=app.icon
    return img
  }
  const trigger=button(null,null,'wp-bee-trigger',t('Open Bee Flow'))
  trigger.append(mark(),node('span','','Bee Flow'))
  trigger.setAttribute('aria-controls','wp-bee-panel')
  trigger.setAttribute('aria-expanded','false')
  tools.prepend(trigger)

  const panel=node('aside')
  panel.id='wp-bee-panel'
  panel.dataset.wpAssistantPanel=''
  panel.setAttribute('aria-label','Bee Flow')
  panel.hidden=true
  panel.inert=true
  const bar=node('div','wp-bee-head')
  const expand=button(null,'expand','wp-bee-icon wp-bee-expand',t('Vergroten'))
  const close=button(null,'close','wp-bee-icon',t('Bee Flow sluiten'))
  const external=node('a','wp-bee-icon wp-bee-external')
  external.href=app.href
  external.target='_blank'
  external.rel='noopener noreferrer'
  external.title=t('Openen in nieuw tabblad')
  external.setAttribute('aria-label',external.title)
  external.append(icon('launch'))
  const slot=node('div','wp-share-slot')
  slot.hidden=true
  bar.append(mark(),node('h2','','Bee Flow'),slot,external,expand,close)
  const preview=node('div','wp-bee-preview')
  preview.hidden=true
  const row=node('div','wp-bee-row')
  const label=node('label','',t('Jouw concept'))
  const discard=button(null,'close','wp-bee-icon',t('Concept verwijderen'))
  const text=node('textarea')
  text.id='wp-bee-text'
  label.htmlFor=text.id
  text.rows=4
  text.maxLength=8000
  text.autocomplete='off'
  text.spellcheck=false
  row.append(label,discard)
  const hint=node('p','wp-bee-hint',t('Controleer de tekst. Invoegen verstuurt niets.'))
  const actions=node('div','wp-bee-actions')
  const copy=button(t('Kopiëren'))
  const insert=button(t('Invoegen'),null,'wp-bee-insert')
  const replace=button(t('Concept vervangen'))
  replace.hidden=true
  actions.append(replace,copy,insert)
  preview.append(row,text,hint,actions)
  const status=node('p','wp-bee-status')
  status.setAttribute('role','status')
  const loading=node('div','wp-bee-loading',t('Bee Flow laden…'))
  const retry=button(t('Opnieuw verbinden'),null,'wp-bee-retry')
  const offline=node('div','wp-bee-offline')
  offline.hidden=true
  offline.append(node('p','',t('Bee Flow reageert niet.')),retry)
  panel.append(bar,preview,status,loading,offline)
  document.body.append(panel)
  const narrow=matchMedia('(max-width: 760px)')
  let frame,ready,pending,delay,timeout,returnTo,staged='',original=''
  let watching=false
  let enabled=true,routed=false,documentSupport=false,documentMode=false,refreshPending=false
  function send(data){
    const target=getHub(frame,app,state.user,data.type==='onespace:context'&&data.context===null)
    if(!target||target!==ready)return false
    post(target,data)
    return true
  }
  function showDocument(){
    return !cowork.active&&documentSupport&&!!ready&&!documentMode&&!panel.hidden&&!pending&&preview.hidden&&share.showDocument&&
      !document.body.classList.contains('wp-assistant-cover')&&getHub(frame,app,state.user)===ready
  }
  const canAttach=()=>showDocument()&&share.mayAttach
  function onView(){
    if(refreshPending)return
    refreshPending=true
    queueMicrotask(()=>{
      refreshPending=false
      cowork.refresh()
      const source=showDocument()?documentSource(surface()):null
      const sharing=share.area.classList.contains('wp-sharing')
      documents.refresh(source,sharing)
      if(!source||!documents.active&&part.dataset.filename!==source.name){
        panel.classList.remove('wp-document-parts')
        part.setAttribute('aria-expanded','false')
        part.dataset.filename=source?.name||''
      }
      part.hidden=!source||documents.active||!sharing||share.area.classList.contains('wp-share-open')
      part.disabled=!share.mayAttach
      if(panel.classList.contains('wp-has-document')===documents.area.hidden){
        panel.classList.toggle('wp-has-document',!documents.area.hidden)
        if(sharing)share.refresh()
      }
    })
  }
  const share=pageSharing({
    surface,nativePage,asDraft:offer,send,onView,slot,
  })
  const documents=documentEditor({
    surface,available:canAttach,send,notify,
    read:(item,signal)=>documentRequest(item,null,signal),
    save:documentRequest,
    open(){
      if(!canAttach())return false
      documentMode=true
      share.close()
      expand.hidden=true
      size(true,true)
      return true
    },
    back(){
      if(documentMode){
        documentMode=false
        expand.hidden=false
        notify('')
        size(false)
        if(!panel.hidden)share.enter()
      }
      onView()
    },
  })
  const part=button(t('Werken met een fragment'),'angle','wp-document-parts-toggle')
  part.setAttribute('aria-expanded','false')
  part.addEventListener('click',event=>{
    if(!event.isTrusted||part.hidden||!canAttach())return
    const expanded=panel.classList.toggle('wp-document-parts')
    part.setAttribute('aria-expanded',String(expanded))
    share.refresh()
  })
  documents.area.append(part)
  bar.after(documents.area,share.area)
  bar.insertBefore(documents.toolbar,external)
  // A local recording never inherits a chat's permissions. Closing page
  // sharing also retires every outstanding screen control and action id.
  const cowork=coworkPanel({
    surface,send,notify,
    available:()=>enabled&&!routed&&!panel.hidden&&!documentMode&&!pending&&preview.hidden&&share.canRecord,
    session(){
      const hub=getHub(frame,app,state.user)
      return hub&&hub===ready?hub.location.pathname:null
    },
    sharing:()=>share.sharing,
    prepare(){share.close();documents.close();notify('')},
    layout({local,watching:live,wizard}){
      panel.classList.toggle('wp-cw-local',local)
      panel.classList.toggle('wp-cw-watching',live)
      panel.classList.toggle('wp-cw-wizard',wizard)
      if(frame)frame.inert=local
      if(watching===live)return
      watching=live
      if(!panel.hidden)size(false,true)
    },
    exit({close:requested,interrupted}){
      if(requested){hide();restore()}
      else if(interrupted&&!panel.hidden)share.enter(narrow.matches)
      onView()
    },
  })
  bar.insertBefore(cowork.entry,external)
  panel.append(cowork.area)
  function notify(message){
    status.textContent=message
  }
  function update(){
    insert.disabled=!!pending||!ready||!text.value.trim()
    text.readOnly=!!pending
    discard.disabled=!!pending
    replace.disabled=!!pending
    onView()
  }
  function begin(message){
    original=message
    staged=''
    replace.hidden=true
    text.value=message
    preview.hidden=!message
    notify('')
    update()
    if(message)text.focus({preventScroll:true})
  }
  discard.addEventListener('click',()=>{begin('');close.focus()})
  replace.addEventListener('click',()=>begin(staged))
  text.addEventListener('input',update)
  function unsupported(){
    if(!preview.hidden)notify(t('Invoegen is niet beschikbaar. Kopieer de tekst en plak hem zelf in Bee Flow.'))
  }
  function post(target,data){
    // Use this realm's method so WebKit also attributes the source to the host.
    window.postMessage.call(target,{version:1,...data},location.origin)
  }
  function hello(){
    const target=getHub(frame,app,state.user)
    if(target)post(target,{type:'onespace:hello'})
    waitForHub()
  }
  function waitForHub(){
    clearTimeout(delay)
    delay=setTimeout(()=>{
      if(ready||panel.hidden)return
      loading.hidden=true
      offline.hidden=false
      unsupported()
    },8000)
  }
  window.addEventListener('message',event=>{
    if(!event.isTrusted||event.origin!==location.origin||!event.source||event.data?.version!==1||!frame)return
    const {type,id,status:result}=event.data
    // Agent Hub opens a saved assignment before the queued close message
    // reaches this frame. Only a terminal acknowledgement may detach.
    const leaving=type==='bee-flow:cowork-closed'&&result==='saved'
    if(event.source!==getHub(frame,app,state.user,type==='bee-flow:context-remove'||leaving))return
    if(app.id==='beeflow_link'&&type==='bee-flow:workspace-reset'){
      documents.close(false)
      cowork.reset()
      cowork.capabilities([])
      share.capabilities([])
      ready=null
      documentSupport=false
      update()
      return
    }
    if(app.id==='beeflow_link'&&event.source===ready&&type==='bee-flow:workspace-pause'){
      share.revalidate(true)
      return
    }
    if(app.id==='beeflow_link'&&event.source===ready&&type==='bee-flow:workspace-resume'){
      share.revalidate(false)
      return
    }
    if(type==='bee-flow:ready'){
      clearTimeout(delay)
      if(!ready)notify('')
      offline.hidden=loading.hidden=true
      ready=event.source
      documentSupport=typeof documentRequest==='function'&&Array.isArray(event.data.capabilities)&&
        event.data.capabilities.includes('document-v1')
      cowork.capabilities(event.data.capabilities,event.data.coworkSession)
      share.capabilities(event.data.capabilities)
      update()
      return
    }
    if(event.source===ready&&['bee-flow:cowork-result','bee-flow:cowork-saved','bee-flow:cowork-closed'].includes(type)){
      if(cowork.receive(event.data)==='detached'){
        documentSupport=false
        share.capabilities([])
        update()
      }
      return
    }
    if(event.source===ready&&['bee-flow:document-result','bee-flow:document-save','bee-flow:document-close'].includes(type)){
      documents.receive(event.data)
      return
    }
    if(event.source===ready&&['bee-flow:context-result','bee-flow:context-remove','bee-flow:page-cancel','bee-flow:page-action'].includes(type)){
      share.receive(event.data)
      return
    }
    if(type!=='bee-flow:draft-result'||!pending||pending!==id||event.source!==ready)return
    clearTimeout(timeout)
    pending=null
    if(result==='accepted'){
      begin('')
      notify(t('Concept ingevoegd. Je kiest zelf of je het verstuurt.'))
      frame.focus()
    }else if(result==='busy'){
      notify(t('Bee Flow is bezig of bevat al tekst. Je bestaande concept is behouden.'))
    }else unsupported()
    update()
  })
  copy.addEventListener('click',async()=>{
    try{
      await navigator.clipboard.writeText(text.value)
      notify(t('Concept gekopieerd.'))
    }catch{
      text.focus()
      text.select()
      notify(t('Kopieer de geselecteerde tekst met je toetsenbord of het kopieermenu.'))
    }
  })
  insert.addEventListener('click',event=>{
    if(!event.isTrusted||pending||panel.hidden||preview.hidden||!text.value.trim()||text.value.length>8000)return
    const target=getHub(frame,app,state.user)
    if(!target||target!==ready){ready=null;unsupported();update();return}
    pending=requestId()
    update()
    timeout=setTimeout(()=>{pending=null;unsupported();update()},5000)
    post(target,{type:'onespace:draft',id:pending,text:text.value})
  })
  function size(full,opening=false){
    const enlarged=full||(narrow.matches&&!watching)
    if(enlarged&&!panel.hidden&&!opening)share.beforeCover()
    panel.classList.toggle('wp-bee-full',full)
    document.body.classList.toggle('wp-assistant-cover',!panel.hidden&&enlarged)
    document.body.classList.toggle('wp-assistant-docked',!panel.hidden&&!enlarged)
    expand.title=full?t('Terug naar zijpaneel'):t('Vergroten')
    expand.setAttribute('aria-label',expand.title)
    expand.replaceChildren(icon(full?'shrink':'expand'))
    if(!panel.hidden)share.refresh()
    window.dispatchEvent(new Event('resize'))
  }
  narrow.addEventListener('change',()=>{if(!panel.hidden)size(panel.classList.contains('wp-bee-full'))})
  function restore(){
    if(!routed)return
    routed=false
    onRestore()
  }
  function hide(focus=true,switching=false){
    if(panel.hidden)return
    cowork.reset()
    documents.close(true,false)
    documentMode=false
    expand.hidden=false
    if(switching)share.suspend()
    else share.close()
    panel.hidden=true
    panel.inert=true
    clearTimeout(delay)
    offline.hidden=true
    trigger.setAttribute('aria-expanded','false')
    trigger.setAttribute('aria-label',t('Open Bee Flow'))
    trigger.title=t('Open Bee Flow')
    size(false)
    if(focus)(returnTo?.isConnected&&returnTo?.offsetWidth?returnTo:trigger).focus({preventScroll:true})
  }
  function show(context,full=false){
    if(!enabled||cowork.active)return
    const opening=panel.hidden
    if(opening){returnTo=document.activeElement;share.enter(full||narrow.matches)}
    panel.hidden=false
    panel.inert=false
    trigger.setAttribute('aria-expanded','true')
    trigger.setAttribute('aria-label',t('Sluiten')+' · Bee Flow')
    trigger.title=t('Sluiten')+' · Bee Flow'
    size(full,opening)
    if(!frame){
      frame=node('iframe')
      frame.title='Bee Flow'
      frame.dataset.wpPane='bee_flow'
      frame.dataset.onespaceBeeFlow='true'
      frame.dataset.onespaceBeeUi='compact-v1'
      frame.referrerPolicy='no-referrer'
      frame.addEventListener('load',()=>{
        loading.hidden=true
        documentSupport=false
        documents.close(false)
        cowork.reset()
        cowork.capabilities([])
        share.capabilities([])
        ready=null
        update()
        hello()
      })
      frame.src=app.href
      panel.append(frame)
    }
    if(!ready)hello()
    const message=context&&beeDraft(context)
    if(message)offer(message)
    else if(!preview.hidden)text.focus()
    else close.focus({preventScroll:true})
  }
  function offer(message){
    if(pending||cowork.active)return
    if(text.value.trim()&&text.value!==original){
      staged=message
      replace.hidden=false
      notify(t('Je hebt je concept aangepast. Wil je het vervangen?'))
      text.focus()
    }else begin(message)
  }
  // A retry is always explicit. Keep the local draft, clear all grants
  // and never resubmit a previous message or action on a new connection.
  retry.addEventListener('click',event=>{
    if(!event.isTrusted||offline.hidden||ready||pending||panel.hidden)return
    share.close()
    share.capabilities([])
    documents.close(false)
    share.enter(panel.classList.contains('wp-bee-full')||narrow.matches)
    notify('')
    offline.hidden=true
    loading.hidden=false
    close.focus({preventScroll:true})
    frame.src=app.href
    waitForHub()
  })
  function dismiss(){
    if(cowork.dismiss(true))return
    hide()
    restore()
  }
  close.addEventListener('click',dismiss)
  trigger.addEventListener('click',()=>panel.hidden?show():dismiss())
  expand.addEventListener('click',()=>{
    if(documents.active||!cowork.area.hidden)return
    const enlarge=!panel.classList.contains('wp-bee-full')
    size(enlarge)
    restore()
  })
  panel.addEventListener('keydown',e=>{
    if(!e.defaultPrevented&&e.key==='Escape'){e.preventDefault();e.stopPropagation();if(!cowork.dismiss())dismiss()}
  })
  return {
    setEnabled(value){
      enabled=value
      trigger.hidden=!enabled||document.body.dataset.wpView===beeId
      if(!enabled){
        routed=false
        if(panel.hidden)share.close()
        else hide(false)
      }
    },
    draft(context){if(context?.kind&&beeDraft(context))show(context)},
    open(){if(!cowork.active){routed=true;show(null,true)}},
    suspend(target){
      if(panel.hidden)return
      if(cowork.explaining)cowork.dismiss()
      if(!cowork.active){documents.close();share.suspend(target)}
    },
    resume(doc){
      if(cowork.active)cowork.refresh()
      else if(!panel.hidden&&!documentMode)share.resume(doc)
    },
    change(key){
      routed=false
      if(cowork.explaining)cowork.dismiss()
      if(cowork.active&&key!==beeId){cowork.refresh();return}
      documents.close()
      if(key===beeId||narrow.matches||panel.classList.contains('wp-bee-full'))hide(false,key!==beeId)
      if(!panel.hidden)share.enter(false,key)
      trigger.hidden=!enabled||key===beeId&&!document.body.classList.contains('wp-assistant-cover')
    },
  }
}
