// SPDX-License-Identifier: AGPL-3.0-or-later
import {t} from '../i18n.js'
import {visibleReader} from './bee-native.js'
import {allowedDocument,dialogSurface,genericSurface} from './bee-generic.js'
import {accessibleName,approved,caption,consumeFields,empty,fieldActions,formBinding,identity,metadata,risk,safeFieldValue,writeEmpty} from './bee-fields.js'

// Extend the app's own controls, never replace or bypass them. In particular
// message bodies, galleries of user content and rich editors are not toolbars.
const dedicated=new Set(['home','planner','tasks','bookings','spreed','talk','mail','calendar','contacts','notes','files'])
const internal=new Set(['home','planner','tasks','bookings'])
const mail=new Set(['mail','beeflow_mail'])
const compose='#beeflow-mail section.op[data-opsteller]'
const editing='.opstellen,.composer,.composer--draft,.drafts.active,.draft.active,.mail-composer,.op[data-opsteller]'
const protectedApps=/^(?:settings|admin|personal|passwords?|passman|assistant|beeflow_link|beeflow_native|app_api|app_api_bee_flow_.+)$/i
const protectedAreas=[
  '#viewer','.office-editor','#iframeEditor','#richdocumentsframe','#euroofficeFrame','#euroofficeViewerFrame',
  '.pl-warning','.pl-alert','.pl-quick-add','.pl-aside[open]','.wt-editor[open]','.bk-editor','.bk-invite',
].join(',')
const blocked=[
  '[hidden]','[inert]','[aria-hidden=true]','[aria-disabled=true]',':disabled','[aria-busy=true]',
  '[data-sensitive]','[data-private]','[data-secret]','[data-no-share]','[data-lpignore]',
  '[contenteditable]','[download]','[formaction]','[formtarget]','[form]','[formmethod]','[formnovalidate]',
  '[commandfor]','[popovertarget]','[onclick]','[oninput]','[onchange]','[data-href]','[data-url]',
  '#header','#wp-launcher','#wp-rail','#wp-bee-panel','.wp-bee','.wp-assistant-action','.wp-share','footer',
  '.sensitive','.private','.confidential','.account-settings','.app-navigation-settings','.app-sidebar__settings',
  'iframe','object','embed','template','pre','code','blockquote','[role=log]','[role=alert]','[role=tooltip]',
  '.notification','.notifications','.toast','.editor','.signature','.draft','.drafts','.composer','.opstellen',
  '.message--editing','.message--failed','.message--sending','.message--pending','.message--unsent','.message-main--editing',
  '.ProseMirror','.CodeMirror','.cm-editor','.note-content','.contact-details','.pl-poker','.pl-aside','.wt-editor',
  '.new-message-form','.message-body','.message-main','.chat','.messages-list__scroller','.rich-contenteditable',
  '#mail-message','.mail-message-body','.envelope-list','.rij','.lees','.op[data-opsteller]','.bk-detail',
  '.files-list__row-name-link','.pl-card','.pl-row-title','.wt-row','.wp-card','.wp-row','.wp-tabs',
  '[class*="password" i]','[class*="secret" i]','[class*="token" i]','[class*="credential" i]',
  '[class*="draft" i]','[class*="composer" i]','[class*="settings" i]','[class*="security" i]',
].join(',')
const buttons='button,[role=button],a[href],[role=menuitem],[role=option]'
const committing=/\b(?:save|opslaan|bewaar|bewaren|apply|toepassen|bevestig(?:en)?|confirm|done|klaar|finish|afronden|voltooien|gereed|ok|akkoord)\b/iu
const formAction=/\b(?:new|nieuwe?|create|maken|aanmaken|add|toevoegen|next|volgende|verder|continue|zoeken|zoek|search|find|filter|filteren)\b/iu
const dangerousRoute=/(?:^|[\/_-])(?:actions?|execute|run|settings|personal|security|login|logout|oauth2?|auth|authorize|reset|tokens?|passwords?|credentials?|install|payment|redirect|external|proxy|openurl|public|invite|accept|join|leave|connect|disconnect|subscribe|unsubscribe|sync|restore|archive|edit|create|update|delete|remove|send|publish|share|download|export|upload)(?:$|[\/_-])/i

function ordinaryLink({doc,app},el){
  if(el.localName!=='a'||!el.getAttribute('href')||el.matches('[target],[download],[ping],[referrerpolicy],[rel~=external],[attributionsrc]')||
     doc.querySelector('base[target]')||app==='circles')return ''
  try{
    const url=new URL(el.href)
    const here=doc.location
    const mount=here.pathname.match(/^(.*?\/apps\/)([\w-]+)(?:\/|$)/)
    if(!mount||mount[2]!==app||url.origin!==here.origin||url.search||url.hash||url.username||url.password||
      !url.pathname.startsWith(mount[1]+app+'/')||url.href===here.href)return ''
    const path=url.pathname.slice(mount[1].length+app.length)
    if(!/^\/[\w/-]{1,180}$/.test(path)||path.includes('//')||dangerousRoute.test(path)||risk(path))return ''
    return url.href // host-only binding
  }catch{return ''}
}

// These controls have a more specific contract than a generic button or
// link. A failed check must not expose the same element under a weaker rule.
const reserved=[
  '#app-dashboard .dashboard-widget .recommendation',
  '.app-contacts .contacts-list a.list-item__anchor','.app-contacts .new-contact-button-wide',
  '.app-calendar .app-navigation-header .new-event','.app-calendar .app-navigation-header__filter input',
].join(',')
const drawer='div.app-navigation:not(.app-navigation--closed) > nav#app-navigation-vue.app-navigation__content[aria-hidden=false]'
const nested='a,button,input,textarea,select,iframe,object,embed,[contenteditable],[role=textbox],[role=button],[data-private],[data-sensitive],[data-no-share],[data-secret]'
const appMount=(doc,app)=>{
  const mount=doc.location.pathname.match(/^(.*?\/apps\/)([\w-]+)(?:\/|$)/)
  return mount?.[2]===app?mount[1]+app+'/':''
}

function contactTarget(el,mount){
  if(!el.getAttribute('href')||el.ownerDocument.querySelector('base[target]'))return ''
  try{
    const url=new URL(el.href)
    if(url.origin!==location.origin||url.username||url.password||url.search||url.hash||
      !url.pathname.startsWith(mount)||url.href===el.ownerDocument.location.href)return ''
    // The localised group may contain spaces. Only the opaque contact ID
    // can contain a plus sign and trailing Base64 padding.
    const rest=url.pathname.slice(mount.length)
    if(!/^(?:[\p{L}\d_-]|%20){1,100}\/[A-Za-z0-9_+-]{1,256}={0,2}\/?$/u.test(rest))return ''
    const path=rest.replaceAll('%20',' ')
    return risk(path)||dangerousRoute.test(path)?'':url.href
  }catch{return ''}
}

function menuTarget(el,root,newContact){
  if(!root.contains(el)||el.closest(blocked+',form,[role=form],label,[role=textbox]')||
    el.matches('[role],[target],[ping],[referrerpolicy],[rel~=external],[attributionsrc],[aria-labelledby],[aria-current=page],[data-action],[data-command]')||
    el.querySelector(nested)||typeof el.onespaceAction==='function'||metadata(el)||metadata(root))return false
  for(let parent=el.parentElement;parent&&parent!==root;parent=parent.parentElement){
    if(parent.matches('button,a,[role=button],[role=link],[role=option],[role=menuitem]'))return false
    if(!metadata(parent))continue
    // Only the known New contact button shares this wrapper with Import.
    // Ignore precisely that CSS class, never an attribute or another action.
    if(!newContact||parent!==el.parentElement||!parent.matches('div.import-and-new-contact-buttons'))return false
    const wrapper=parent.cloneNode(false)
    wrapper.classList.remove('import-and-new-contact-buttons')
    if(metadata(wrapper))return false
  }
  return true
}

export function menuActions(owner,{add,read,visible,completeCaption}){
  const {doc,app,screenSupport}=owner
  const path=doc.location.href,mount=appMount(doc,app)
  const selector=app==='dashboard'?'main#app-dashboard':'#content-vue.app-'+app
  const root=doc.querySelector(selector)
  const active=()=>owner.app===app&&owner.doc===doc&&owner.screenSupport===screenSupport&&doc.location.href===path&&
    !document.hidden&&!document.body.matches('.wp-assistant-cover,.wp-switching')&&allowedDocument(doc)&&
    !doc.querySelector(protectedAreas)&&doc.querySelector(selector)===root&&doc.querySelectorAll(selector).length===1
  if(!mount||!root||!active())return
  function offer(type,query,caption){
    if(!screenSupport&&type!=='person')return
    const field=type==='filter',link=type==='person',file=type==='file'
    let budget=120
    for(const el of root.querySelectorAll(query)){
      if(--budget<0)break
      function describe(reader){
        if(!el.matches(query)||!menuTarget(el,root,type==='new-person')||!visible(el))return null
        const area=el.closest(link?'.contacts-list':file?'.dashboard-widget':drawer)
        if(!area||!root.contains(area))return null
        const nameEl=caption?el.querySelector(caption):el
        if(!nameEl||caption&&el.querySelectorAll(caption).length!==1)return null
        const name=field?'':completeCaption(nameEl,reader,80)
        if(!field&&(!name||risk(name)||nameEl.clientWidth&&nameEl.scrollWidth>nameEl.clientWidth+1))return null
        const aria=el.getAttribute('aria-label')||''
        let label,href=''
        if(link){
          href=contactTarget(el,mount)
          if(!href||aria&&aria!==name)return null
          label=t('Contact openen · {name}',{name})
        }else if(file){
          if(el.matches('[href],[aria-label]')||!el.title.endsWith('/'+name))return null
          label=t('Bestand openen · {name}',{name})
        }else{
          if(el.matches('[href],[title],[aria-controls],[aria-haspopup]'))return null
          if(field){
            if(!/^Filter (?:afspraken|evenementen|events) ?\.\.\.$/.test(aria)||el.placeholder!==aria||el.labels?.length||
              el.matches('[autocomplete],[readonly],[aria-readonly=true],[list]')||!empty(el))return null
            label=t('Afspraken filteren')
          }else if(type==='event'){
            if(!(name==='Afspraak'&&aria==='Maak nieuwe afspraak'||name==='Evenement'&&aria==='Maak nieuw evenement'||name==='Event'&&/^Create (?:a )?new event$/.test(aria)))return null
            label=t('Formulier voor een nieuwe afspraak openen')
          }else{
            if(aria||!['Nieuwe contactpersoon','New contact'].includes(name))return null
            label=t('Nieuwe contactpersoon aanmaken')
          }
        }
        const binding=JSON.stringify([type,identity(root),identity(area),identity(el.parentElement),identity(el),
          identity(nameEl),field?'':nameEl.innerText,aria,href])
        return {binding,label}
      }
      const action=describe(read)
      if(!action)continue
      let used=false
      add(el,action.label,{binding:action.binding,operation:type==='event'?'calendar:open':undefined,kind:field?'fill':'activate',mutation:!link&&!file,run(value,signal){
        const valid=()=>{
          if(signal?.aborted||!active())return false
          const now=describe(visibleReader(doc).read)
          return now?.binding===action.binding&&now.label===action.label
        }
        if(used||!field&&value!==undefined||!valid())return false
        used=true
        if(type==='event'){
          // A narrow Calendar uses a focus-trapping drawer. Collapse it
          // in the same click before Vue mounts the teleported editor.
          const toggle=el.closest('.app-navigation')?.querySelector('button.app-navigation-toggle[type=button][aria-controls=app-navigation-vue][aria-expanded=true]')
          const overlay=toggle&&doc.defaultView.matchMedia('(max-width: 1024px)').matches&&
            ['Navigatie sluiten','Close navigation'].includes(toggle.getAttribute('aria-label'))&&
            !toggle.closest('form,a')&&!toggle.matches('[form],[onclick]')&&visible(toggle)
          el.click()
          if(overlay&&!signal?.aborted&&toggle.isConnected&&toggle.getAttribute('aria-expanded')==='true'&&
            el.closest('.app-navigation')?.contains(toggle)&&visible(toggle))toggle.click()
          return !signal?.aborted
        }
        return field?writeEmpty(el,value,valid,false,signal):click(el,null,signal)
      }})
    }
  }
  if(app==='contacts'){
    offer('new-person',drawer+' .app-navigation__search div.import-and-new-contact-buttons > button.new-contact-button-wide.button-vue[type=button]')
    offer('person','.contacts-list a.list-item__anchor[href]','.list-item-content__name')
  }else if(app==='calendar'){
    offer('event',drawer+' .app-navigation-header button.new-event.button-vue[type=button]')
    offer('filter',drawer+' .app-navigation-header .app-navigation-header__filter .app-navigation-search__input input[type=search]')
  }else if(app==='dashboard'){
    offer('file','.dashboard-widget a.recommendation[tabindex="0"]',':scope > .details > .file-name')
  }
}

function actionName(el,api){
  if(el.querySelector('a,button,input,textarea,select,iframe,object,embed,[contenteditable],[role=textbox],[data-private],[data-sensitive],[data-no-share]'))return ''
  const text=el.innerText?.normalize('NFKC').replace(/\s+/gu,' ').trim()||''
  if(text){
    if(!approved(text))return ''
    const label=el.closest('form')?caption(el,null,api):api.read(el,72)
    if(label!==text)return ''
    if(api.enhanced&&el.matches('[aria-label],[aria-labelledby]')){
      const name=accessibleName(el,api)
      if(!name||name.toLocaleLowerCase()!==label.toLocaleLowerCase())return ''
    }
    return label
  }
  if(!api.enhanced||!el.matches('[aria-label],[aria-labelledby],[title]'))return ''
  // Icon-only buttons may have a visually hidden icon or SVG title. Only the
  // explicit accessible name of the visible target may label a command.
  const walker=el.ownerDocument.createTreeWalker(el,4)
  let left=32
  for(let node=walker.nextNode();node;node=walker.nextNode()){
    if(--left<0||node.data.trim()&&!node.parentElement.closest('svg title'))return ''
  }
  return accessibleName(el,api)
}

function ordinaryTarget(el,root){
  if(!root.contains(el)||el.closest(blocked)||el.closest(reserved)||typeof el.onespaceAction==='function'||metadata(el))return false
  for(let parent=el.parentElement;parent&&parent!==root;parent=parent.parentElement){
    if(parent.matches('button,a,[role=button],[role=link],[role=option],[role=menuitem]')||metadata(parent))return false
  }
  return true
}

function describeButton(owner,api,el,surface){
  const {root,enhanced,visible}=api
  if(!el.matches(buttons)||!ordinaryTarget(el,root)||!visible(el)||
    el.matches('[role=tab],[role=checkbox],[role=switch],[role=radio],[role=menuitemcheckbox],[role=menuitemradio],[role=link]:not(a),button[type=reset],[aria-selected=true],[aria-current=page]')||
    el.closest('label,[role=textbox]'))return null
  const link=el.matches('a[href]')
  const form=el.closest('form,[role=form]')
  if(!enhanced&&(link||form||!surface.accepts(el)||!el.matches('button,[role=button]')))return null
  if(el.matches('button[type=submit]')&&!form||!link&&el.hasAttribute('href'))return null
  const name=actionName(el,api)
  if(!name)return null
  const base=identity(root)+'.'+identity(el)+'.'
  if(link){
    const target=!form&&ordinaryLink(owner,el)
    return target?{label:t('Link openen · {name}',{name}),binding:base+target,link:true}:null
  }
  let proof=''
  // A modal can place the primary button after its form. Bind the complete
  // dialog too, so no button can submit a draft from a sibling field.
  const loose=!form&&/\b(?:create|maken|aanmaken|add|toevoegen)\b/iu.test(name)&&
    el.parentElement.querySelector('input:not([type=search]),textarea,select,[contenteditable]')
  const scope=surface.title?root:form||(loose&&el.parentElement)
  if(scope&&(form||scope.querySelector('input,textarea,select,form,[contenteditable]'))){
    if(!enhanced||internal.has(owner.app)||!formAction.test(name)&&!committing.test(name))return null
    if(form&&el.matches('button')&&el.form&&el.form!==form)return null
    proof=formBinding(scope,visible)
    if(!proof||form&&form!==scope&&!formBinding(form,visible))return null
  }else if(committing.test(name))return null
  const label=el.matches('[role=menuitem]')?t('Menuoptie · {name}',{name}):
    el.matches('[role=option]')?t('Kies “{name}”',{name}):t('Knop gebruiken · {name}',{name})
  const final=proof&&!/\b(?:next|volgende|verder|continue)\b/i.test(name)
  return {label,binding:base+proof,form,consume:final?scope:null}
}

// Permit the app's own click/submit handlers. Prevent the browser's native
// form navigation (including an accidental GET with all fields in its URL).
function click(el,form,signal){
  const win=el.ownerDocument.defaultView
  const prevent=event=>{if(event.target===form)event.preventDefault()}
  if(form)win.addEventListener('submit',prevent,true)
  try{
    el.click()
    return !signal?.aborted
  }finally{
    if(form)win.removeEventListener('submit',prevent,true)
  }
}

function blankBody(el){
  if(!el.isContentEditable)return false
  // A fresh Mail Plus message starts with <p><br></p>, optionally followed
  // by a signature. Never select, read or replace the signature or replies.
  if(!el.childNodes.length)return el
  const first=el.firstChild
  if(!first.matches?.('p')||first.childNodes.length!==1||first.firstChild.localName!=='br'||
    el.childNodes.length>2||el.childNodes.length===2&&!el.lastChild.matches?.('div[data-handtekening]'))return false
  return first
}

function fillBody(el,value,valid){
  if(!safeFieldValue(value)||!valid())return false
  el.focus({preventScroll:true})
  const doc=el.ownerDocument,target=blankBody(el)
  if(doc.activeElement!==el||!target||!valid())return false
  const range=doc.createRange()
  range.selectNodeContents(target)
  range.collapse(true)
  const selection=doc.getSelection()
  selection.removeAllRanges()
  selection.addRange(range)
  return valid()&&doc.execCommand('insertText',false,value)
}

function draftActions(api,root,calendar){
  const fields=calendar?[
    ['.bewerk__kop input.bewerk__titel[type=text]',t('Titel van de afspraak invullen')],
    ['.bewerk__details > .bewerk__rij > input[type=text]',t('Locatie van de afspraak invullen')],
    ['.bewerk__details > .bewerk__rij > textarea',t('Beschrijving van de afspraak invullen')],
  ]:[
    ['.op__lijf .op__velden input.op__onderwerp[type=text]',t('Onderwerp van het concept invullen')],
    ['.op__lijf .op__editor[contenteditable=true][role=textbox]',t('Berichttekst in het lege concept invullen'),true],
  ]
  for(const [selector,label,body] of fields){
    const el=root.querySelector(selector)
    if(!el||api.claimed?.(el))continue
    const stamp=()=>identity(root)+'.'+identity(el)
    const binding=stamp()
    const ready=()=>root.querySelectorAll(selector).length===1&&root.querySelector(selector)===el&&stamp()===binding&&api.visible(el)&&!metadata(el)&&
      !el.closest('[data-private],[data-sensitive],[data-no-share],[data-secret],[data-lpignore],[inert],[hidden],[aria-readonly=true],[readonly],:disabled,[autocomplete],[oninput],[onchange]')&&
      (body?!!blankBody(el):empty(el))
    if(!ready())continue
    let used=false
    api.add(el,label,{kind:'fill',fieldScope:root,binding,unknown:true,mutation:true,run(value,signal){
      const valid=()=>!signal?.aborted&&api.guard(el)&&ready()
      if(used||!valid())return false
      used=true
      return (body?fillBody(el,value,valid):writeEmpty(el,value,valid))&&!signal?.aborted
    }})
  }
}

// On a narrow Photos pane the expanded navigation covers the gallery
// heading. In that case bind only the visible navigation, never the gallery
// behind it, and require the very same heading, toggle and drawer on use.
function photoDrawer({app,doc,screenSupport}){
  if(!screenSupport||app!=='photos'||!appMount(doc,app)||!allowedDocument(doc))return null
  const nav=doc.querySelector('#content-vue.app-photos '+drawer)
  const root=nav?.parentElement
  const toggle=root?.querySelector('.app-navigation-toggle-wrapper button.app-navigation-toggle[aria-expanded=true][aria-controls=app-navigation-vue]')
  const heading=doc.querySelector('#content-vue.app-photos .photos-navigation__title__main')
  if(!toggle||!heading||doc.querySelectorAll('#app-navigation-vue').length!==1||root.closest(blocked)||metadata(root)||metadata(nav))return null
  const box=heading.getBoundingClientRect()
  if(!box.width||!box.height||!nav.contains(doc.elementFromPoint(box.left+box.width/2,box.top+box.height/2)))return null
  return {root,nav,toggle,heading}
}

function currentSurface(owner,dialog){
  const {doc,app,screenSupport}=owner
  if(!doc?.body||protectedApps.test(app)||doc.querySelector(protectedAreas)||(!screenSupport&&dedicated.has(app)))return null
  if(mail.has(app)&&doc.querySelector(editing)){
    const composers=doc.querySelectorAll(compose)
    if(dialog||!screenSupport||!allowedDocument(doc)||composers.length!==1||composers[0].matches('.op--klein')||doc.querySelector('.composer,.drafts.active,.opstellen'))return null
    return {root:composers[0],editor:'mail'}
  }
  if(dialog)return app==='circles'||internal.has(app)?null:dialog
  const surface=genericSurface(doc)
  if(!surface)return photoDrawer(owner)
  if(screenSupport){
    const container=surface.root.closest('#content-vue,#content,#beeflow-mail,#beeflow-agenda')
    if(container&&!container.closest(blocked))surface.root=container
  }
  return surface
}

export function universalActions(owner,api,dialog=null){
  const surface=currentSurface(owner,dialog)
  if(!surface)return
  const {doc,app}=owner
  const {root}=surface
  const enhanced=!!owner.screenSupport
  const path=doc.location.href
  const inSurface=el=>!surface.nav||el===surface.toggle||surface.nav.contains(el)&&
    el.matches('.app-navigation-entry > a.app-navigation-entry-link,.photos-filters-input input[type=search]')
  const guard=(el,container=root)=>{
    if(owner.doc!==doc||owner.app!==app||!!owner.screenSupport!==enhanced||doc.location.href!==path||!el.isConnected||!container.contains(el))return false
    const now=currentSurface(owner,dialogSurface(owner))
    return now?.root===root&&now.editor===surface.editor&&now.title===surface.title&&now.nav===surface.nav&&
      now.toggle===surface.toggle&&now.heading===surface.heading&&inSurface(el)&&
      (surface.editor||ordinaryTarget(el,container))
  }
  const accept=el=>inSurface(el)&&ordinaryTarget(el,root)&&(!internal.has(app)||!el.closest('form,[role=form]'))
  const tools={...api,enhanced,root,guard,accept}
  if(surface.editor)return draftActions(tools,root,surface.editor==='calendar')
  let left=220
  function offer(container,trigger){
    const scoped={...tools,root:container}
    const before=identity(trigger)
    for(const el of container.querySelectorAll(buttons)){
      if(--left<0)break
      if(!inSurface(el)||api.claimed?.(el))continue
      const action=describeButton(owner,scoped,el,surface)
      if(!action)continue
      let used=false
      api.add(el,action.label,{binding:before+'.'+action.binding,mutation:!action.link,unknown:true,run(value,signal){
        if(used||value!==undefined||signal?.aborted||!guard(el,container))return false
        if(trigger&&(before!==identity(trigger)||popup(trigger)!==container))return false
        const fresh=describeButton(owner,{...scoped,read:visibleReader(doc).read},el,surface)
        if(fresh?.label!==action.label||fresh.binding!==action.binding||fresh.form!==action.form||fresh.consume!==action.consume)return false
        used=true
        if(fresh.consume)consumeFields(fresh.consume)
        return click(el,fresh.form,signal)
      }})
    }
  }
  // A Vue popup may be rendered outside #content. It must still be owned
  // by a visible, expanded control inside this app on every revalidation.
  function popup(trigger){
    const id=trigger.getAttribute('aria-controls')
    if(!id||!/^[-\w:.]{1,100}$/.test(id)||trigger.getAttribute('aria-expanded')!=='true'||
      !ordinaryTarget(trigger,root)||!api.visible(trigger)||trigger.closest('form,[role=form]'))return null
    const menu=doc.getElementById(id)
    if(!menu?.matches('[role=menu],[role=listbox]')||root.contains(menu)||menu.contains(root)||
      menu.closest(blocked)||metadata(menu)||menu.querySelector('form,input,textarea,select,[contenteditable]'))return null
    return menu
  }
  if(enhanced&&!dialog&&!surface.nav){
    const offered=new Set()
    for(const trigger of root.querySelectorAll(':is(button,[role=button],[role=combobox])[aria-expanded=true][aria-controls]')){
      if(--left<0||offered.size>=4)break
      const menu=popup(trigger)
      if(menu&&!offered.has(menu)){offered.add(menu);offer(menu,trigger)}
    }
  }
  offer(root)
  fieldActions(owner,tools)
}

// Some empty views have no item or heading yet, only a toolbar. Share the
// application name in that case, never the surrounding DOM or draft values.
export function universalPage(owner){
  if(!owner?.screenSupport||!owner.label||!owner.doc?.body)return null
  const {doc}=owner
  const dialog=dialogSurface(owner)
  let found=false
  const visible=el=>{
    if(!el?.isConnected||el.closest('[hidden],[inert],[aria-hidden=true],:disabled'))return false
    const r=el.getBoundingClientRect()
    return r.width>=4&&r.height>=4&&el.contains(doc.elementFromPoint(r.left+r.width/2,r.top+r.height/2))
  }
  universalActions(owner,{visible,read:visibleReader(doc).read,add(){found=true}},dialog)
  return found?{title:owner.label,sections:[]}:null
}
