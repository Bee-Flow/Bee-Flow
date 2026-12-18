// SPDX-License-Identifier: AGPL-3.0-or-later
import {t} from '../i18n.js'
import {canHit,safeActionValue} from './bee-controls.js'
import {allowedDocument,genericSurface} from './bee-generic.js'
import {accessibleName,approved,caption,metadata,risk} from './bee-fields.js'
import {visibleReader} from './bee-native.js'

const privateApp=/(?:^|[^a-z0-9])(?:admin|settings|personal|security|privacy|passwords?|passman|vault|assistant|chat|spreed|talk|call|app_api|bee[_-]?flow(?!_(?:mail|agenda)\b)|richdocuments|eurooffice|office|login|logout|oauth2?|auth|authorize|recovery|tokens?|credentials?|twofactor|resetpassword)(?:$|[^a-z0-9])/i
const assistant='#wp-bee-panel,[data-wp-assistant-panel],[data-wp-cowork],.wp-assistant-action,.wp-bee-trigger,.wp-bee,.wp-share,[data-onespace-bee-flow],[data-app^=app_api_bee_flow_]'
const privateArea=[
  '#header',assistant,'[data-sensitive]','[data-private]','[data-secret]','[data-no-share]','[data-lpignore]',
  '[hidden]','[inert]','[aria-hidden=true]','[aria-disabled=true]',':disabled','[readonly]','[aria-readonly=true]',
  'iframe','object','embed','template','pre','code','blockquote','[contenteditable]','[role=log]','[role=alertdialog]','[role=tooltip]',
  '.notification','.notifications','.toast','.editor','.signature','.draft','.drafts','.composer','.opstellen','.op[data-opsteller]',
  '#viewer','#mail-message','#mail-content','.lees','.mail-message-body','.message-body','.message-main','.chat','.chatView',
  '.app-talk','.app-spreed','.conversation','.messages-list__scroller','.new-message-form','.rich-contenteditable',
  '.ProseMirror','.CodeMirror','.cm-editor','.note-content','.note-preview','.contact-details','.bk-invite','.pl-poker',
  '.private','.confidential','.sensitive','.account-settings','.app-navigation-settings','.app-sidebar__settings',
  '[class*="password" i]','[class*="secret" i]','[class*="credential" i]','[class*="security" i]','[class*="settings" i]',
  '[class*="draft" i]','[class*="composer" i]','[download]','[target]','[formaction]','[formtarget]','[form]','[ping]','[rel~=external]',
].join(',')
const ownApps=new Set(['home','tasks','planner','bookings','calendar','mail','beeflow_mail','beeflow_agenda','files','contacts','notes','dashboard','photos','circles'])
const modal='dialog[open],[role=dialog],[aria-modal=true]'
const nested='input,textarea,select,option,output,iframe,object,embed,[contenteditable],[role=textbox],[data-no-share],[data-private],[data-sensitive],[data-secret]'
const clickable='button,a[href],[role=button],[role=menuitem],[role=tab],[role=checkbox],[role=switch],[role=radio],input[type=checkbox],input[type=radio]'
const edits='textarea,select,input:not([type]),input[type=text],input[type=search],input[type=date],input[type=time],input[type=datetime-local],input[type=number]'
const homeFile='.wp-row .wp-col-name > a[href],.wp-card > a[href]'
const mailRow='.lijst .rij,.envelope-list .envelope'
const calendarItem='.raster .afspraak,.fc-view-harness .fc-event'
const unsafeForm='input[type=password],input[type=email],input[type=tel],[autocomplete*=password i],[autocomplete*=one-time-code i],[autocomplete*=webauthn i],[autocomplete*="cc-" i],[data-lpignore],[data-secret],[data-sensitive],[data-private],[data-no-share],[name*=password i],[name*=token i],[name*=secret i]'
const clean=s=>s.normalize('NFKC').replace(/\s+/gu,' ').trim()

// Never derive a name from a path, selector, id, form value, selected option,
// placeholder, document title or arbitrary page text. Only complete labels.
function safeName(raw,file=false){
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- A single character class on at most 80 code units.
  if(typeof raw!=='string'||raw.length>80||/[\p{C}\u2028\u2029]/u.test(raw))return ''
  const name=clean(raw)
  const base=file?name.replace(/\.(?:pdf|md|txt|docx?|xlsx?|pptx?|od[stpg]|csv|rtf|json|xml|zip|ics|vcf|jpe?g|png|gif|webp|svg|mp[34])$/i,''):name
  if(!approved(base)||!safeActionValue(name)||!/[\p{L}]/u.test(base)||
     !/^[\p{L}\p{M}\d ',’()+&–—-]+$/u.test(base)||/\d{5}|[a-f\d]{8,}|\b(?=\w*\d)(?=\w*[a-z])\w{12,}|\b(?:bearer|session|code|pin|id|uuid|confidential|private|secret|geheim|sk-|ghp-)\b/iu.test(base))return ''
  return name
}

export function candidate(el,type){
  // A menu opener is navigation chrome. Capture the user's choice instead.
  if(el.closest(assistant+',button[aria-haspopup=menu],#header,#wp-rail .wp-all,#wp-launcher .wp-panel-close,#wp-launcher .wp-appsearch'))return false
  if(type==='change')return el.matches('input:not([type=checkbox],[type=radio]),select,textarea')
  return !!el.closest([clickable,mailRow,calendarItem,'#wp-rail [data-app]','#wp-launcher [data-app]'].join(','))
}

function ignored(el){
  return !!el.closest(privateArea)
}

export function activeApp(owner){
  if(!owner?.doc?.body||!owner.doc.defaultView||owner.doc.hidden||!owner.app||privateApp.test(owner.app))return null
  const {doc,app}=owner
  if(doc.location.origin!==location.origin||!/^https?:$/.test(doc.location.protocol)||privateApp.test(doc.body.dataset.wpApp||''))return null
  if(doc!==document){
    const frame=doc.defaultView.frameElement
    if(!frame?.matches('#wp-stage > iframe.wp-app-pane.wp-shown[data-wp-pane]')||frame.ownerDocument!==document||
       frame.contentDocument!==doc||!frame.isConnected||frame.closest('[inert],[hidden],[aria-hidden=true],#wp-bee-panel,[data-wp-assistant-panel]'))return null
  }
  const route=decodeURIComponent(doc.location.pathname+doc.location.search+doc.location.hash).normalize('NFKC')
  if(privateApp.test(route)||/%[\da-f]{2}/i.test(route))return null
  const label=app==='mail'&&/^e-?mail$/i.test(owner.label)?owner.label:safeName(owner.label)
  return label?{app,doc,label}:null
}

// Only the destination confirmed by the authenticated host is displayed.
export function launchTarget(el,{doc,app}){
  if(el.ownerDocument===document){
    const link=el.closest('#wp-rail [data-app],#wp-launcher [data-app]')
    const id=link?.dataset.app
    if(id&&id!==app&&/^[\w-]{1,64}$/.test(id)&&!privateApp.test(id))return id
  }
  if(el.ownerDocument!==doc)return
  if(app==='calendar'&&el.closest('.wp-calendar-switch button.wp-calendar-bookings'))return 'bookings'
  if(app==='bookings'&&el.closest('.wp-calendar-switch button.bk-agenda'))return 'calendar'
}

// Calendar's view menu fades in. A trusted click can arrive while the
// popover is still transparent. Confirm the resulting, visible calendar
// grid instead of relaxing hit testing or reading text from the menu.
export function calendarChoice(el){
  const button=el.closest('.action-item__popper [role=menu] button[role=menuitem]')
  if(!button||ignored(button)||metadata(button)||button.closest('form,[role=form],'+modal))return null
  if(button.querySelector('.view-week-icon'))return {grid:'fc-timeGridWeek-view',name:t('Week')}
  if(button.querySelector('.view-module-icon'))return {grid:'fc-dayGridMonth-view',name:t('Maand')}
  if(button.querySelector('.view-day-icon'))return {grid:'fc-timeGridDay-view',name:t('Dag')}
  return null
}

export function shownCalendarView(doc,{grid,name}){
  const view=doc.querySelector('.fc-view-harness-active > .'+grid)
  if(view&&!ignored(view)&&allowedDocument(doc)&&canHit(view))return t('Weergave ‘{name}’ openen',{name})
  return ''
}

function localTarget(el){
  try{
    const url=new URL(el.href||el.action,el.ownerDocument.location.href)
    const path=decodeURIComponent(url.pathname+url.search+url.hash)
    return url.origin===location.origin&&!url.username&&!url.password&&!privateApp.test(path)&&
      !/%[\da-f]{2}/i.test(path)&&!risk(path)
  }catch{return false}
}

function tools(doc,dialog){
  const root=dialog||doc.body
  const visible=el=>!ignored(el)&&canHit(el,dialog)
  return {root,visible,read:visibleReader(doc).read}
}

function completeName(el,api,file=false){
  if(!el||ignored(el)||el.querySelector(nested)||el.clientWidth>0&&el.scrollWidth>el.clientWidth+1)return ''
  const name=api.read(el,80)
  return name&&name===clean(el.innerText)?safeName(name,file):''
}

function knownField(app,el){
  if(app==='tasks'&&el.closest('#wp-tasks')){
    if(el.matches('.wt-quick input[type=text]'))return t('Taak')
    const names={title:t('Titel'),description:t('Notities'),due:t('Einddatum'),start:t('Startdatum'),priority:t('Prioriteit'),labels:t('Labels')}
    if(Object.hasOwn(names,el.dataset.wtField))return names[el.dataset.wtField]
  }
  if(app==='planner'&&el.closest('#wp-planner')){
    const names={title:t('Titel'),description:t('Omschrijving'),due:t('Deadline'),start:t('Startdatum'),priority:t('Prioriteit'),list:t('Kolom'),status:t('Status'),
      checks:t('Checklist'),type:t('Kaarttype'),points:t('Story points'),sprint:t('Planning'),parent:t('Bovenliggende kaart')}
    if(Object.hasOwn(names,el.dataset.plField))return names[el.dataset.plField]
  }
  if(['calendar','beeflow_agenda'].includes(app)){
    if(el.matches('.event-popover .property-title__input input,.bewerk__kop input.bewerk__titel'))return t('Titel')
    if(el.matches('.event-popover .property-title-time-picker input'))return t('Tijdvak')
    if(el.matches('.event-popover__location-row textarea,.bewerk__details > .bewerk__rij > input[type=text]'))return t('Locatie')
    if(el.matches('.event-popover textarea.textarea--description,.bewerk__details > .bewerk__rij > textarea'))return t('Omschrijving')
  }
}

function labelFor(el,api){
  if(el.labels?.length){
    if(el.labels.length!==1)return ''
    return safeName(caption(el.labels[0],el,api))
  }
  if(el.hasAttribute('aria-labelledby')){
    const scope=el.closest('form,[role=form]')||api.root
    const refs=el.getAttribute('aria-labelledby').trim().split(/\s+/)
    if(refs.length>3)return ''
    for(const id of refs){
      const label=el.ownerDocument.getElementById(id)
      if(!label?.matches('label,legend,span')||!scope.contains(label)||label.closest('article,[role=document]'))return ''
    }
  }
  if(el.matches('[aria-label],[aria-labelledby]'))return safeName(accessibleName(el,api))
  return ''
}

function describeField(app,el,api,change){
  if(!el.matches(change?edits:'input[type=checkbox],input[type=radio]')||
     el.matches('[autocomplete]:not([autocomplete=on i],[autocomplete=off i]),[list]'))return null
  if(el.matches('input[type=search]'))return {text:t('Zoeken')}
  const name=knownField(app,el)||labelFor(el,api)
  if(!name)return null
  return change?{field:name}:{text:t('Wijzig ‘{name}’',{name})}
}

// Extract only the button the user chose. Enumerating all pageControls here
// would also inspect unrelated editors, input values and entire lists.
function actionName(app,el,api){
  if(app==='home'&&el.matches(homeFile)){
    const name=completeName(el.querySelector('strong'),api,true)
    return name&&t('Bestand ‘{name}’ openen',{name})
  }
  if(app==='files'&&el.matches('.files-list__row-name-link')){
    const name=completeName(el.querySelector('.files-list__row-name-text'),api,true)
    return name&&t('Openen · {name}',{name})
  }
  if(app==='tasks'&&el.matches('#wp-tasks .wt-row .wt-open')){
    const name=completeName(el.querySelector('.wt-title > span'),api)
    return name?t('Taak ‘{name}’ openen',{name}):t('Taak openen')
  }
  if(app==='planner'&&el.matches('#wp-planner .pl-card-title > button,#wp-planner button.pl-row-title')){
    const name=completeName(el.querySelector('.pl-truncate')||el,api)
    return name?t('Kaart ‘{name}’ openen',{name}):t('Plannerkaart openen')
  }
  if(['mail','beeflow_mail'].includes(app)&&el.matches(mailRow))return t('E-mail openen')
  if(app==='calendar'&&el.matches('[role=menu] button[role=menuitem]')){
    const name=completeName(el.querySelector('.action-button__text'),api)
    if(/^(day|week|month|year|list|dag|maand|jaar|lijst|agenda)$/i.test(name)){
      return t('Weergave ‘{name}’ openen',{name})
    }
  }
  if(app==='calendar'&&el.matches('.new-event-today-view-section button')&&
     el.closest('.new-event-today-view-section').querySelector('button')===el&&
     /^(event|new event|afspraak|nieuwe afspraak|gebeurtenis|nieuwe gebeurtenis)$/i.test(clean(el.innerText))){
    return t('Nieuwe afspraak')
  }
  if(['calendar','beeflow_agenda'].includes(app)&&el.matches(calendarItem)){
    const name=completeName(el.querySelector('.afspraak__titel,.fc-event-title'),api)
    return name&&t('Afspraak openen · {name}',{name})
  }
  if(el.querySelector(nested+',a,button')||el.closest('.contacts-list,.note-entry,.rij,.envelope,.wp-row,.wp-card,.wt-row,.pl-card'))return ''
  if(el.matches('a[href]')){
    if(!el.closest('nav,[role=navigation],[role=menu],.app-navigation,.app-navigation-entry-link')||el.closest('article,[role=document]'))return ''
    const name=completeName(el.querySelector('.app-navigation-entry__name')||el,api)
    return name&&t('Openen · {name}',{name})
  }
  // Caption checks only static inline words. For an icon-only button the
  // explicit accessible label is used, never a tooltip or the icon's title.
  const text=el.innerText?.trim()
  const name=text?safeName(caption(el,null,api)):labelFor(el,api)
  if(!name)return ''
  if(el.matches('[role=tab]'))return t('Tabblad “{name}” openen',{name})
  if(el.matches('[role=checkbox],[role=switch],[role=radio]'))return t('Wijzig ‘{name}’',{name})
  return name
}

export function describe({app,doc},target,type){
  if(target.closest('#wp-rail,#wp-launcher')||ignored(target)&&!target.closest('svg,[aria-hidden=true]'))return null
  const change=type==='change'
  let el=change?target:target.closest(clickable)
  if(!change&&['mail','beeflow_mail'].includes(app)){
    const row=target.closest(mailRow)
    if(row&&!target.closest('button,input,[role=button]'))el=row
    else if(row)return null
  }
  if(!change&&['calendar','beeflow_agenda'].includes(app))el=el||target.closest(calendarItem)
  if(!el||ignored(el)||metadata(el)||el.closest('.rij--concept,.envelope--draft,.message--editing,.message--failed'))return null
  const dialog=el.closest(modal)
  if(!allowedDocument(doc,dialog)||!canHit(el,dialog))return null
  if(!dialog&&!ownApps.has(app)&&!genericSurface(doc))return null
  const form=el.closest('form,[role=form]')
  if(form&&(form.hasAttribute('target')||form.hasAttribute('action')&&!localTarget(form)))return null
  for(const scope of [dialog,form]){
    if(scope&&(metadata(scope)||scope.querySelector(unsafeForm)))return null
  }
  const link=target.closest('a[href]')
  if(link&&(!localTarget(link)||link!==el&&!el.matches(mailRow)))return null
  const api=tools(doc,dialog)
  if(change||el.matches('input'))return describeField(app,el,api,change)
  const text=actionName(app,el,api)
  return text?{text}:null
}
