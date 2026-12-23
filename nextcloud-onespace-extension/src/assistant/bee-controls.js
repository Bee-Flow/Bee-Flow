// SPDX-License-Identifier: AGPL-3.0-or-later
import {t} from '../i18n.js'
import {viewerSurface,viewerActions} from './bee-viewer.js'
import {activeEditor} from './bee-editor.js'
import {calendarActions,calendarRoot} from './bee-calendar.js'
import {cardEditorActions} from './bee-card-editor.js'
import {taskEditorActions} from './bee-task-editor.js'
import {officeActions,officeSurface,isOfficeControl} from './bee-office.js'
import {visibleReader} from './bee-native.js'
import {dialogSurface,genericSurface} from './bee-generic.js'
import {menuActions,universalActions} from './bee-universal.js'
import {teamActions,teamStepActions} from './bee-teams.js'
import {scrollActions} from './bee-screen.js'
import {internalActions} from './bee-internal.js'
import {draftFieldId} from './bee-fields.js'

// The model receives short-lived IDs and labels. It cannot provide a URL,
// select a node, run a script or ask for the current value of any field.
const privateUi=[
  '[hidden]','[inert]','[aria-hidden=true]','[aria-disabled=true]',':disabled',
  '[data-sensitive]','[data-private]','[data-secret]','[data-no-share]',
  '#header','#wp-launcher','#wp-bee-panel','.wp-assistant-action','[download]',
  '[formaction]','[formtarget]','[popoverTarget]','[target=_blank]',
  'iframe','object','embed','.password-confirmation','.account-settings',
  '.message--failed','.message--editing','.envelope--draft','.rij--concept',
].join(',')
const forbidden=/\b(?:admin|settings|instellingen|beveiliging|security|privacy|passwords?|wachtwoorden?|wachtwoord|credentials?|log\s*(?:in|out)|sign\s*(?:in|out)|uitloggen|inloggen|authori[zs]e|autoriseren|permissions?|machtigingen|recovery|betaling|pay(?:ment)?|checkout|facturering|token|secret|pincode|verification|verificatie|authenticator|sleutel|[a-z]*key|2fa|mfa|otp)\b/iu
const privateValue=/(?:[<>@]|:\/\/|\b(?:www\.|mailto:|data:|javascript:|blob:|file:|tel:)|(?:^|\s)\/\/|[\p{Cc}\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]|\b(?:sk[-_]|ghp_|AKIA)[a-zA-Z0-9_-]{12}|[A-Za-z0-9_-]{48})/iu
function plain(s,max){
  if(typeof s!=='string'||s.length>max||s.length>500||!s.trim())return false
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- Static patterns on at most 500 characters. Variable runs start at a word boundary.
  const normalized=s.normalize('NFKC')
  return normalized.length<=max&&!privateValue.test(normalized)&&!forbidden.test(normalized)
}
const modalSelector='dialog,[role=dialog],[role=alertdialog],[aria-modal=true]'
const internal=new Set(['home','planner','tasks','bookings'])
const readOnlyPage=/^(?:assistant|settings|personal|admin|passwords?|passman|beeflow_link|beeflow_native|app_api(?:_.*)?|bee_?flow|login|logout|security|oauth2?|auth|authorize|recovery|tokens?|credentials?|twofactor|resetpassword)$/i
export function safeActionValue(s){return !!plain(s,500)}

// Use the original text only as a veto, never as the label. An overlay or
// clipped suffix could otherwise turn a longer action into a misleading one.
function completeCaption(el,read,max=100){
  if(!el)return ''
  const label=read(el,max)
  if(!label||label.endsWith('…')||label.endsWith('...'))return ''
  const whole=el.innerText?.normalize('NFKC').replace(/\s+/gu,' ').trim()
  return whole===label?label:''
}

export function canHit(el,permittedDialog=null){
  if(!el?.isConnected||el.closest(modalSelector)!==permittedDialog)return false
  if(el.closest(privateUi)){
    // Office commands must also be registered by this exact live session.
    // Sharing, consent and the rest of the sidebar are never targets.
    if(!el.matches('#wp-bee-office button[data-wp-office],#wp-bee-office > output:is([data-wp-office=excel],[data-wp-office=word],[data-wp-office=powerpoint])')||!isOfficeControl(el))return false
  }
  let node=el, win=el.ownerDocument.defaultView
  let r=el.getBoundingClientRect()
  if(r.width<4||r.height<4)return false
  let x=r.left+r.width/2,y=r.top+r.height/2
  for(;;){
    if(!win||x<0||y<0||x>=win.innerWidth||y>=win.innerHeight||win.location.origin!==location.origin)return false
    const hit=win.document.elementFromPoint(x,y)
    if(!hit||!node.contains(hit))return false
    for(let n=node;n;n=n.parentElement){
      const css=win.getComputedStyle(n)
      if(css.visibility!=='visible'||css.display==='none'||Number(css.opacity)<.15||css.contentVisibility==='hidden'||css.clip!=='auto')return false
    }
    if(win===window)return true
    node=win.frameElement
    // The only permitted enclosing frame is the active OneSpace pane.
    // A nested editor or any of the hidden, preloaded apps is never a target.
    if(!node?.matches('#wp-stage > iframe.wp-app-pane.wp-shown[data-wp-pane]')||
      !node.isConnected||node.inert||node.hidden||node.parentElement.closest(privateUi))return false
    r=node.getBoundingClientRect()
    x+=r.left+node.clientLeft
    y+=r.top+node.clientTop
    win=win.parent
  }
}

function sameAppLink(el,pattern,shortcut=false){
  if(!el?.matches('a[href]')||el.download||el.hasAttribute('target')||el.getAttribute('ping'))return false
  try{
    const href=el.href
    if(typeof href!=='string'||href.length>4096)return false
    const url=new URL(href)
    return url.origin===location.origin&&!url.username&&!url.password&&!url.search&&
      (!url.hash||shortcut&&['#/mail','#/agenda','#/planner','#/tasks','#/bookings'].includes(url.hash))&&pattern.test(url.pathname)
  }catch{return false}
}

function fillEmpty(el,value){
  if(!canHit(el)||!el.matches('input[type=search],input[type=text],input:not([type]),textarea')||el.value||
    el.readOnly||el.disabled||!safeActionValue(value)||(el.maxLength>=0&&value.length>el.maxLength))return false
  const w=el.ownerDocument.defaultView
  const type=el.tagName==='TEXTAREA'?w.HTMLTextAreaElement:w.HTMLInputElement
  const setter=Object.getOwnPropertyDescriptor(type.prototype,'value')?.set
  if(!setter)return false
  el.focus({preventScroll:true})
  if(!canHit(el)||el.value)return false
  setter.call(el,value)
  el.dispatchEvent(new w.Event('input',{bubbles:true}))
  return el.value===value
}

function draftInTalk(el,value){
  if(!safeActionValue(value)||!canHit(el)||!el.isContentEditable||el.textContent.trim()||el.querySelector('img,video,a,[data-mention]'))return false
  const d=el.ownerDocument
  el.focus({preventScroll:true})
  if(d.activeElement!==el||el.textContent.trim()||!canHit(el))return false
  // Input only. Never simulate Enter or a submit. Talk owns draft storage.
  const range=d.createRange()
  range.selectNodeContents(el)
  range.collapse(false)
  const selection=d.getSelection()
  selection.removeAllRanges()
  selection.addRange(range)
  if(!d.execCommand('insertText',false,value))return false
  return el.textContent.trim()===value.trim()
}

function talkControls(doc,{add,read,first,search,buttons}){
  const root=doc.querySelector('.app-talk,.app-spreed')
  if(!root)return
  const active=first(root,'.conversation-header__text .title,.top-bar__title .conversation-title')
  for(const name of root.querySelectorAll('.conversation .list-item-content__name .text')){
    const link=name.closest('a.list-item__anchor')
    const room=completeCaption(name,read,85)
    if(!room||room===active||!sameAppLink(link,/\/call\/[a-zA-Z0-9_-]+\/?$/))continue
    add(link,t('Gesprek openen · {name}',{name:room}),{binding:link.href})
  }
  search(root,'.conversations-search input',t('Zoeken in Talk'))
  buttons(root,'.wp-action-bookings,.talk-dashboard__actions > button')
  const composer=root.querySelector('form.new-message-form .rich-contenteditable__input[role=textbox]')
  const exact=Array.from(root.querySelectorAll('.conversation-header__text .title,.top-bar__title .conversation-title')).some(el=>completeCaption(el,read,85)===active)
  if(active&&exact&&composer?.isContentEditable&&!composer.textContent.trim()&&
     !composer.closest('.message--editing,.message-form--edit')&&!composer.querySelector('[data-mention],a,img,video')){
    add(composer,t('Concept opstellen in {name}',{name:active}),{kind:'fill',binding:active,run:value=>draftInTalk(composer,value)})
  }
}

function mailControls(doc,{add,first,search,buttons}){
  const root=doc.querySelector('#beeflow-mail,.app-mail')
  if(doc.querySelector('.op[data-opsteller]')||!root||root.querySelector('.opstellen:not([hidden]),.composer--draft,.drafts.active,[data-knop=concept-bewerken]'))return
  search(root,'input.zoek__invoer,input[type=search]',t('Zoeken in mail'))
  buttons(root,'.wp-action-tasks,.lintknop--primair,.lijst__tab,.lees__start button,.app-navigation__new button')
  for(const el of root.querySelectorAll('.lijst .rij,.envelope-list .envelope')){
    const name=first(el,'.rij__titel,.envelope__subtitle__subject__text')
    if(!name)continue
    const link=el.querySelector('a.list-item__anchor')
    if(link&&!sameAppLink(link,/\/apps\/mail\/.+/))continue
    add(link||el,t('Mail openen · {name}',{name}),{binding:link?.href||''})
  }
}

// Normal local links stay inside the app that is being shared. Compare
// resolved paths against the active app mount, including subfolder installs.
function appLink(owner,el){
  if(!sameAppLink(el,/^\//)||!el.getAttribute('href')||el.hasAttribute('onclick')||el.hasAttribute('download'))return false
  const mount='/apps/'+owner.app+'/'
  const path=owner.doc.location.pathname
  const pos=(path+'/').indexOf(mount)
  if(pos<0)return false
  const root=path.slice(0,pos)+mount
  const url=new URL(el.href)
  if(!url.pathname.startsWith(root)||url.href===owner.doc.location.href||/%|\\/.test(url.pathname))return false
  return !/(?:^|\/)(?:admin|settings|personal|security|login|logout|reset|oauth|auth|delete|remove|send|publish|share|download|export|upload|tokens?|password|credentials?|execute|install|payment|action)(?:\/|$)/i.test(url.pathname)
}

function teamsControls(owner,{add,read,search}){
  const root=owner.doc.querySelector('#content.app-circles > #circles-teams > #content-vue.app-teams')
  if(!root)return
  const nav=root.querySelector('#app-navigation-vue[aria-hidden=false]:not(.app-navigation--closed)')
  for(const entry of root.querySelectorAll('main#app-content-vue a[class*="team-card_"]')){
    const name=completeCaption(entry.querySelector('span[class*="team-card__name_"]'),read,80)
    if(!name||!appLink(owner,entry)||!/\/teams\/team\/[\w-]+(?:\/folder)?\/?$/.test(new URL(entry.href).pathname))continue
    add(entry,t('Team openen · {name}',{name}),{binding:entry.href})
  }
  search(root,'main#app-content-vue input[type=search]',t('Teams zoeken'))
  for(const link of nav?.querySelectorAll('.team-navigation__entry .app-navigation-entry:not(.active) > a.app-navigation-entry-link')||[]){
    const name=completeCaption(link.querySelector('.app-navigation-entry__name'),read,80)
    if(!name||!appLink(owner,link))continue
    add(link,t('Openen · {name}',{name}),{binding:link.href})
  }
  const addTeam=nav?.querySelector('.team-navigation__add button.action-item__menutoggle')
  const label=completeCaption(addTeam?.querySelector('.button-vue__text'),read)
  if(label)add(addTeam,label)
  const open=root.querySelector('button.app-navigation-toggle[aria-expanded=false],.app-navigation-toggle button[aria-expanded=false]')
  if(open&&!nav)add(open,t('Teamnavigatie openen'))
}

function teamsActions(owner,api,dialog){
  if(owner.app!=='circles')return
  const {app}=owner
  const surface=dialog||genericSurface(owner.doc)
  if(!surface)return
  const {root}=surface
  if(dialog&&app==='circles'){
    teamStepActions(owner,{...api,root,visible:el=>canHit(el,root.isConnected?root:null)})
    return
  }
  if(app==='circles'){
    teamsControls(owner,api)
    // In step-by-step mode expose the actual opening, name and confirmation
    // controls. The short form performs precisely one verified team creation.
    if(!owner.flow||owner.approval==='all')teamActions(owner,{...api,visible:el=>canHit(el,el?.closest(modalSelector)||null)})
  }
}

// Restore the association only by enumerating the current UI again. This map
// lives in the host, never in the payload, a query parameter or local storage.
export function pageControls(owner,page){
  const choices=[]
  if(!owner||!page||document.hidden||document.body.matches('.wp-assistant-cover,.wp-switching'))return choices
  const {app,doc}=owner
  if(!doc?.body||doc.hidden||readOnlyPage.test(app))return choices
  if(owner.screenSupport&&doc.querySelector('#euroofficeFrame')&&officeSurface(owner)){
    officeActions(owner,{visible:el=>canHit(el),add:(element,label,options)=>{
      if(isOfficeControl(element)&&plain(label,100)&&canHit(element))choices.push({
        ...options,id:options.officeId||'c'+(choices.length+1),element,label,allowedDialog:null,safe:false,
      })
    }})
    return choices
  }
  const viewer=viewerSurface(owner)
  if(!viewer&&doc.querySelector('#viewer,.office-editor,#iframeEditor,#richdocumentsframe,#euroofficeFrame,#euroofficeViewerFrame'))return choices
  const appointment=calendarRoot(owner),editor=activeEditor(owner)
  const dialog=editor||viewer||appointment?null:dialogSurface(owner),allowedDialog=appointment||editor||viewer?.dialog||dialog?.root||null
  const visible=element=>canHit(element,allowedDialog)
  if([...doc.querySelectorAll('input[type=password],dialog[open],[role=dialog],[aria-modal=true],[role=alertdialog]')]
    .some(el=>el!==allowedDialog&&!el.closest('[inert]')&&el.getClientRects().length&&doc.defaultView.getComputedStyle(el).visibility!=='hidden'))return choices
  const {read,first}=visibleReader(doc)
  const launchers=[]
  const add=(element,label,options={})=>{
    const group=options.destination?launchers:choices
    if(group.length>=50||!plain(label,100)||!visible(element))return
    const {kind='activate',binding='',run,safe=false,mutation=false,unknown=false}=options
    if(!['activate','focus','fill'].includes(kind)||typeof binding!=='string')return
    if(element.matches('a[href]')&&(!sameAppLink(element,/^\//,options.shortcut)||!binding))return
    if(element.ownerDocument!==doc&&element.ownerDocument!==document)return
    if(element.closest('form')&&kind!=='fill'&&!(run&&(mutation&&(editor||unknown||app==='circles'&&allowedDialog)||options.scroll&&editor)))return
    const id=owner.flow===true?draftFieldId(options.fieldScope,options.fieldTarget||element,options.operation):undefined
    group.push({id,element,label,kind,binding,allowedDialog,operation:options.operation,destination:options.destination,safe:!!safe&&!mutation&&!unknown,unknown,mutation,run:run||(()=>{
      if(kind==='focus')element.focus({preventScroll:true})
      else element.click()
      return true
    })})
  }
  const buttons=(root,selector)=>{
    for(const el of root?.querySelectorAll(selector)||[]){
      const label=completeCaption(el,read)
      if(label&&!label.endsWith('…'))add(el,label)
    }
  }
  const search=(root,selector,label)=>{
    const el=root?.querySelector(selector)
    if(el&&!el.value&&!el.readOnly&&el.matches('input[type=search],input[type=text],input:not([type])'))
      add(el,label,{kind:'fill',safe:true,run:value=>fillEmpty(el,value)})
  }
  const api={add,first,read,visible,search,buttons,completeCaption}
  if(viewer)viewerActions(viewer,api)
  if(viewer?.dialog){
    // A viewer covers Files. Only its own controls and scrolling are reachable.
  }else if(appointment){
    calendarActions(owner,{...api,root:appointment})
  }else if(editor){
    if(app==='planner')cardEditorActions(owner,{...api,root:editor})
    else taskEditorActions(owner,{...api,root:editor})
  }else if(dialog){
    teamsActions(owner,api,dialog)
  }else if(internal.has(app))internalActions(owner,api)
  else if(app==='spreed'||app==='talk')talkControls(doc,api)
  else if(app==='mail')mailControls(doc,api)
  else if(app==='dashboard')menuActions(owner,api)
  else if(app==='calendar'){
    menuActions(owner,api)
    const navigation=doc.querySelector('#content-vue.app-calendar button.app-navigation-toggle[aria-expanded=false]')
    if(navigation&&owner.screenSupport&&navigation.type==='button'&&!navigation.closest('form')&&!navigation.hasAttribute('onclick'))
      add(navigation,t('Kalendernavigatie openen'),{operation:'calendar:navigation'})
    buttons(doc,'#beeflow-mail .hoofd .balk__weergaven button,#beeflow-mail .balk__vandaag,.app-calendar .fc-toolbar button,.wp-action-bookings,.app-calendar .app-navigation__new button')
    for(const el of doc.querySelectorAll('.raster .afspraak:not(.afspraak--spook),.fc-view-harness .fc-event:not(.fc-event-mirror)')){
      const name=first(el,'.afspraak__titel,.fc-event-title')
      if(name&&!el.matches('a[href]'))add(el,t('Afspraak openen · {name}',{name}))
    }
  }else if(app==='contacts'){
    const contacts=doc.querySelector('.app-contacts')
    search(contacts,'.search-contacts-field input',t('Personen zoeken'))
    menuActions(owner,api)
  }else if(app==='notes'){
    buttons(doc,'.app-notes .welcome-content .feature > button,.app-notes .app-navigation__new > button')
    for(const el of doc.querySelectorAll('.app-notes .note-entry a.app-navigation-entry-link')){
      if(!sameAppLink(el,/\/apps\/notes\/note\/\d+\/?$/))continue
      const name=completeCaption(el.querySelector('.app-navigation-entry__name'),read,85)
      if(name)add(el,t('Openen · {name}',{name}),{binding:el.href})
    }
  }else if(app==='files'){
    search(doc,'.app-files .app-navigation-search input,.app-files input[type=search]',t('Bestanden zoeken'))
    for(const el of doc.querySelectorAll('.app-files button.files-list__row-name-link')){
      if(!canHit(el))continue
      const field=el.querySelector('.files-list__row-name-text')
      if(!field||field.scrollWidth>field.clientWidth+1&&field.clientWidth>0)continue
      const name=completeCaption(field,read,86)
      const row=el.closest('.files-list__row')
      const fileId=row?.dataset.cyFilesListRowFileid||row?.dataset.fileid
      if(!name||!fileId||!/^\d+$/.test(fileId))continue
      add(el,t('Openen · {name}',{name}),{binding:fileId})
    }
    for(const el of doc.querySelectorAll('.app-files a.app-navigation-entry-link')){
      if(!sameAppLink(el,/\/apps\/files\/(?:files|personal|recent|favorites|shareoverview|folders|tags)\/?$/))continue
      const label=read(el,86)
      if(label)add(el,t('Openen · {name}',{name:label}),{binding:el.href})
    }
  }else teamsActions(owner,api,dialog)
  if(owner.screenSupport&&(!dialog||app!=='circles'))scrollActions(owner,api,allowedDialog)
  // Use only visible shortcuts from the user's authenticated catalogue.
  // The host handles navigation, including local app aliases and hash routes.
  if(owner.apps&&!allowedDialog){
    // Booking links share Calendar's rail entry. The visible tab has the
    // same navigation contract as a shortcut, including its continuation.
    const bookings=owner.apps.get('bookings')
    if(owner.navigate&&bookings?.parent==='calendar'&&!bookings.external&&
       (app==='calendar'||app==='bookings')&&!doc.querySelector('#wp-bookings .bk-editor')){
      const target=app==='calendar'?'bookings':'calendar'
      const info=owner.apps.get(target)
      const tab=doc.querySelector(app==='calendar'
        ?'.wp-calendar-tools .wp-calendar-switch > button.wp-calendar-bookings'
        :'#wp-bookings .wp-calendar-switch > button.bk-agenda')
      if(info&&!info.external&&tab&&!tab.disabled&&completeCaption(tab,read)===info.name){
        add(tab,t('App openen · {name}',{name:info.name}),{
          destination:target,binding:info.href,run:(_,signal)=>owner.navigate(target,signal),
        })
      }
    }
    const rail=visibleReader(document)
    for(const link of document.querySelectorAll('#wp-rail .wp-pinned a[data-app]')){
      const id=link.dataset.app
      const info=owner.apps.get(id)
      if(!info||id===app||info.external||readOnlyPage.test(id)||forbidden.test(id)||launchers.some(item=>item.destination===id))continue
      const caption=rail.first(link,':scope > span:first-of-type')
      if(!caption||caption!==info.name&&!(id==='bookings'&&caption===t('Afspraken')))continue
      if(new URL(info.href,location.href).href!==link.href)continue
      const step=owner.navigate&&/^[a-zA-Z0-9_-]{1,60}$/.test(id)?
        {destination:id,run:(_,signal)=>owner.navigate(id,signal)}:{}
      add(link,t('App openen · {name}',{name:caption}),{binding:link.href,shortcut:true,...step})
    }
  }
  if(!appointment&&!editor&&!viewer?.dialog){
    const claimed=el=>{
      const overlaps=item=>item.element===el||item.element.contains(el)||el.contains(item.element)
      return choices.some(overlaps)||launchers.some(overlaps)
    }
    universalActions(owner,{...api,claimed},dialog)
  }
  // Never send ambiguous duplicates. A model cannot disambiguate by identifier
  // when the user sees the same caption twice.
  // A long file list must not crowd the pinned apps out of the 50 controls.
  const all=choices.concat(launchers)
  const distinct=a=>!all.some(b=>a!==b&&a.kind===b.kind&&a.label===b.label)
  const pinned=launchers.filter(distinct).slice(0,20)
  const unique=choices.filter(distinct).slice(0,50-pinned.length).concat(pinned)
  return unique.map((action,index)=>({...action,id:action.id||(action.destination?'nav_'+action.destination:'c'+(index+1))}))
}

export const sameControl=(a,b)=>a&&b&&a.id===b.id&&a.element===b.element&&a.destination===b.destination&&a.allowedDialog===b.allowedDialog&&a.operation===b.operation&&a.label===b.label&&a.kind===b.kind&&a.binding===b.binding&&a.safe===b.safe&&a.mutation===b.mutation&&a.unknown===b.unknown
export const controlLabels=controls=>controls.map(({id,label,kind})=>({id,label,kind}))
