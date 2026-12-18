// SPDX-License-Identifier: AGPL-3.0-or-later
import {visibleReader} from './bee-native.js'
import {t} from '../i18n.js'

// Routing information is only a veto. Never put a URL, attribute or value
// from a control into the page shared with the chat.
const privateRoute=/(?:^|[^a-z0-9])(?:admin|settings|personal|security|privacy|passwords?|drafts?|concepten|compose|passman|vault|secrets?|credentials?|login|logout|auth|oauth2?|oidc|saml|twofactor|2fa|mfa|recovery|tokens?|api[_-]?keys?|access[_-]?token|resetpassword|bee[_-]?flow(?!_(?:mail|agenda)\b)|assistant)(?=$|[^a-z0-9])/i
const privateHeading=/\b(?:security|beveiliging|credentials|account settings|wachtwoord(?:en)?|passwords?|recovery codes?|herstelsleutels?|tweestapsverificatie|two[ _-]?factor|access keys?|api[ _-]?keys?|geheimen|secrets?|tokens?|private keys?|billing|payment|betalen|betaling|checkout|card number|iban|bankrekening|creditcard|credit card|admin(?:istrator)?|beheerder|manage users|gebruikersbeheer|login|log in|sign in|inloggen)\b/iu
const privatePath=/(?:^|[^a-z0-9])(?:payments?|pay|billing|checkout|creditcard|cards?[-_]?(?:number|holder)|billing[-_]?info|betalingen?|betalen|beheer|beheerder|signin|signout|log[-_]in|log[-_]out|webauthn|registration|private|prive|confidential)(?=$|[^a-z0-9])/i
const blocked=[
  // The host and the application's own navigation can both surround a view.
  '#header','#wp-rail','#wp-launcher','#wp-bee-panel','.wp-bee','.wp-share','nav','aside','footer',
  '#app-navigation','#app-navigation-vue','.app-navigation','.app-navigation-entry','.app-sidebar','.breadcrumb','.breadcrumbs','.navigation','.nav',
  '[role=navigation]','[role=menuitem]','[role=tab]','[role=menu]','[role=menubar]','[role=tablist]','[role=banner]','[role=contentinfo]',
  'dialog','[role=dialog]','[role=alertdialog]','[role=alert]','[role=log]','[aria-modal=true]',
  '[role=tooltip]','[role=status]','.toast','.notification','.notifications',
  'iframe','object','embed','a','[role=link]','[download]','[href]','[data-href]',
  'form','fieldset','label','input','textarea','select','option','output','[contenteditable]','[role=form]',
  '[role=textbox]','[role=combobox]','[role=search]','[role=searchbox]','[role=listbox]','[role=option]',
  '.input-field','.field','.form-group','.input-group','.form-row','.multi-select','.multiselect','.rich-contenteditable',
  '.ProseMirror','.CodeMirror','.cm-editor','.editor','.composer','.draft','.drafts','.chat','.chatView',
  '.messages-list__scroller','.new-message-form','.message-body','.mail-message-body','.envelope-list',
  '#mail-message','.lees','.opstellen','.op[data-opsteller]','.rij','.note-content','.contact-details','.bk-detail',
  '[data-sensitive]','[data-private]','[data-secret]','[data-no-share]','[data-lpignore]',
  '[class*="password" i]','[class*="credential" i]','[class*="secret" i]','[class*="token" i]',
  '[class*="draft" i]','[class*="composer" i]','[class*="settings" i]','[class*="security" i]',
  '[id*="password" i]','[id*="credential" i]','[id*="secret" i]','[id*="token" i]','[id*="security" i]',
  '.private','.sensitive','.confidential','.signature','code','pre','blockquote','template',
].join(',')
const protectedView=[
  'dialog[open]','[aria-modal=true]','[role=dialog]','[role=alertdialog]','#viewer','.office-editor',
  '#iframeEditor','#richdocumentsframe','#euroofficeFrame','#euroofficeViewerFrame',
  'input[type=password]','[autocomplete~=current-password]','[autocomplete~=new-password]',
  '[autocomplete~=one-time-code]','[autocomplete*="cc-" i]','[data-knop=concept-bewerken]','.drafts.active','.composer--draft',
  '.maprij--actief .file-document-edit-outline-icon','.maprij--actief[data-map=uitgaand]',
].join(',')
const headings='h1,h2,h3,h4,h5,h6,[role=heading],.page-title,.empty-content__name'
const controls='button,[role=button],[role=switch],[role=checkbox],[role=radio]'
const results='li,[role=listitem],tr,[role=row],.list-item-content__name,.result-title,.item-title,.card-title,.label,.title,dt,figcaption'
const snippets='p,.empty-content__description,.summary,.description,.excerpt'
const opaque=/\b[A-F\d]{8}-(?:[A-F\d]{4}-){3}[A-F\d]{12}\b|\b(?=\w*\d)(?=\w*[a-z])[\w-]{20,}\b|\b(?:BEGIN|END) [A-Z ]?PRIVATE KEY\b/i

function centerVisible(el){
  const box=el.getBoundingClientRect()
  return el.contains(el.ownerDocument.elementFromPoint(box.left+box.width/2,box.top+box.height/2))
}

export function allowedDocument(doc,dialog=null){
  if(!doc?.body||!doc.defaultView||doc.visibilityState==='hidden'||doc.body.classList.contains('wp-switching'))return false
  try{
    if(doc.location.origin!==location.origin||!['http:','https:'].includes(doc.location.protocol))return false
    const route=decodeURIComponent(doc.location.pathname+doc.location.search+doc.location.hash).normalize('NFKC')
    if(/%[\da-f]{2}/i.test(route)||[route,doc.body.dataset.wpApp||''].some(path=>privateRoute.test(path)||privatePath.test(path)))return false
    const frame=doc.defaultView.frameElement
    if(doc.defaultView!==doc.defaultView.top&&(!frame||frame.closest('[inert],[hidden],#wp-bee-panel')))return false
  }catch{return false}
  // A modal password prompt must suppress the underlying page as well.
  for(const el of doc.querySelectorAll(protectedView)){
    if(el!==dialog&&el.getClientRects().length&&doc.defaultView.getComputedStyle(el).visibility!=='hidden')return false
  }
  return true
}

// Never share the page underneath a dialog. Even in an ordinary dialog we
// share only its visible heading and the specific controls offered for review.
const modal='dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]'
const privateDialog=[
  'iframe','object','embed','[contenteditable]','[data-no-share]','[data-secret]','[data-sensitive]','[data-private]',
  'input[type=file]','input[type=email]','input[type=tel]','input[type=password]','[autocomplete*=password i]',
  '[autocomplete*=one-time-code i]','[autocomplete^="cc-"]','[formaction]','form[action]','form[target]',
  '[id*=password i]','[id*=secret i]','[name*=password i]','[name*=token i]','[name*=secret i]',
  '.composer','.op[data-opsteller]','.new-message-form','.draft','.private','.confidential','.sensitive',
  '[autocomplete*=cc- i]','[autocomplete*=webauthn i]','[data-lpignore]',
].join(',')
const confidentialDialog=/\b(?:payments?|pay|billing|checkout|betaling|betalen|log\s*in|inloggen|sign\s*in|authori[zs]e|autoriseren|permissions?|machtigingen|mfa|2fa|pin|otp|verification|verificatie|admin|settings|instellingen|privacy|recovery|herstelsleutel)\b/iu
export function dialogSurface(owner){
  if(!owner?.allowDialog)return null
  const {doc,app}=owner
  const open=Array.from(doc.querySelectorAll(modal)).filter(el=>el.getClientRects().length&&doc.defaultView.getComputedStyle(el).visibility!=='hidden')
  const root=open[0]
  if(open.length!==1||!root.matches('dialog[open],[role=dialog][aria-modal=true]')&&!(owner.screenSupport&&root.matches('[role=dialog]'))||root.matches('[role=alertdialog]')||
    root.closest('[inert],[hidden],[aria-hidden=true],[data-no-share],[data-secret],[data-sensitive],[data-private]')||
    !allowedDocument(doc,root)||root.querySelector(privateDialog))return null
  if(app==='circles'&&!root.querySelector('form.dialog .team-wizard'))return null
  // The bundled Agenda uses an ordinary role=dialog and its title is itself
  // an input. Give it a static name, never the entered title or guest list.
  if(owner.screenSupport&&['calendar','beeflow_agenda','beeflow_mail'].includes(app)&&
    root.matches('.bewerk[role=dialog]')&&root.querySelector(':scope > form.bewerk__vorm .bewerk__kop input.bewerk__titel')){
    return {root,title:t('Afspraak bewerken'),editor:'calendar',accepts:()=>false}
  }
  const reader=visibleReader(doc)
  const heading=root.querySelector('h1,h2,h3,.dialog__name,[role=heading]')
  if(heading?.querySelector('input,textarea,select,a,button'))return null
  const name=heading?.innerText||root.getAttribute('aria-label')||''
  const text=name.normalize('NFKC').replace(/\s+/gu,' ').trim()
  if(!text||text.length>110||text.endsWith('...')||/[@<>\p{Cf}]|\d{6,}|\w+:\/\/|[\w-]+\.\p{L}{2,}/iu.test(text)||
    privateHeading.test(text)||confidentialDialog.test(text)||opaque.test(text))return null
  // An accessible name or a heading inside a form can contain draft text.
  // It can veto the dialog, but only the trusted application label is sent.
  let title=reader.read(heading,110)
  if(title!==text){
    if(!owner.screenSupport||!owner.label||!root.querySelector('form')||heading&&!heading.closest('form'))return null
    title=owner.label
  }
  for(const item of root.querySelectorAll('h1,h2,h3,[role=heading],legend,label,button')){
    if(item.querySelector('input,textarea,select')||!item.getClientRects().length)continue
    const text=item.innerText||''
    if(privateHeading.test(text)||confidentialDialog.test(text))return null
  }
  return {root,title,accepts:el=>!!el&&root.contains(el)&&el.closest(modal)===root&&reader.visible(el)&&centerVisible(el)}
}

// Short-lived, tied to this document and layout only. Callers must acquire a
// new surface after navigation or before revalidating an approved action.
export function genericSurface(doc){
  if(!allowedDocument(doc))return null
  const reader=visibleReader(doc)
  let root
  for(const selector of ['#wp-workspace > main','#app-content-vue,#app-content','main,[role=main],.app-content','#content-vue,#content',
    '#onespace-home,#wp-planner,#wp-tasks,#wp-bookings,#beeflow-mail,#beeflow-agenda,#app-dashboard,.app-files,.app-photos,.app-talk,.app-spreed,.app-mail,.app-calendar,.app-activity,.app-notes,.app-contacts,.app-office']){
    root=Array.from(doc.querySelectorAll(selector)).find(el=>!el.closest(blocked)&&reader.visible(el))
    if(root)break
  }
  if(!root)return null
  function accepts(el){
    if(el?.nodeType!==1||el.ownerDocument!==doc||!root.contains(el)||el.closest(blocked))return false
    return reader.visible(el)&&(!el.matches(controls)||centerVisible(el))
  }
  // Some pages put a key or recovery code in the next cell/paragraph.
  // If a visible heading or field label is itself redacted, do not read
  // its values independently or offer controls on that page.
  for(const header of root.querySelectorAll('h1,h2,h3,[role=heading],.page-title,th,dt,[role=columnheader],.field-label,.label')){
    const box=header.getBoundingClientRect()
    if(!box.width||!box.height||box.bottom<=0||box.top>=doc.defaultView.innerHeight)continue
    if(!accepts(header)||header.querySelector(blocked+','+controls))continue
    const name=reader.read(header)
    if(privateHeading.test(name)||(!name&&centerVisible(header)&&doc.createTreeWalker(header,4).nextNode()))return null
  }
  return {root,accepts}
}

export function genericPage(doc){
  const page={sections:[]}
  const surface=genericSurface(doc)
  if(!surface)return page
  const {root,accepts}=surface
  const {read,visible}=visibleReader(doc)
  const used=new Set()
  let budget=5400,inspected=0
  function text(el,max){
    // A selector matching an entire row must never collect a nested input,
    // draft, link or action label as part of the row's plain text.
    if(!accepts(el)||el.closest(controls)||el.querySelector(blocked+','+controls))return ''
    const previous=el.previousElementSibling
    if(previous?.matches('label,legend,span,strong,p')&&visible(previous)&&centerVisible(previous)){
      if(!accepts(previous)||previous.matches('label,legend')||previous.querySelector(blocked))return ''
      const prefix=read(previous,100)
      if(!prefix||privateHeading.test(prefix))return ''
    }
    const value=read(el,max)
    if(!value||privateHeading.test(value)||opaque.test(value))return ''
    return value
  }
  function collect(label,selector,max,count,asTitle=false){
    const items=[]
    for(const el of root.querySelectorAll(selector)){
      if(items.length>=count||budget<32||inspected>=150)break
      const box=el.getBoundingClientRect()
      if(!box.width||!box.height||box.bottom<=0||box.right<=0||box.top>=doc.defaultView.innerHeight||box.left>=doc.defaultView.innerWidth)continue
      inspected++
      let value
      const row=el.closest('tr,[role=row]')
      if(row){
        if(el!==row||!accepts(row))continue
        const cells=row.querySelectorAll(':scope > :is(td,th,[role=cell],[role=gridcell],[role=columnheader])')
        const values=Array.from(cells).slice(0,4)
          .filter(cell=>accepts(cell)&&!cell.querySelector(controls))
          .map(cell=>text(cell,70))
        if(values.some(value=>!value))continue
        value=values.join(' · ')
      }else{
        if(el.matches('li,[role=listitem]')&&el.querySelector('li,[role=listitem],p,'+headings))continue
        value=text(el,max)
      }
      if(!value||used.has(value))continue
      const size=JSON.stringify(value).length+1
      if(size>budget)break
      budget-=size
      used.add(value)
      if(asTitle&&!page.title)page.title=value
      else items.push(value)
    }
    if(items.length)page.sections.push({label,items})
  }
  collect(t('Koppen'),headings,150,8,true)
  collect(t('Resultaten'),results,200,20)
  collect(t('Zichtbare tekst'),snippets,260,8)
  return page
}
