// SPDX-License-Identifier: AGPL-3.0-or-later
import {t} from '../i18n.js'

// Unknown apps can save on any interaction. Report all these operations to
// the host as mutations, including tabs and showing the options of a select.
const textFields='input:not([type]),input[type=text],input[type=search],textarea'
const checks='input[type=checkbox],input[type=radio]'
const fields=textFields+','+checks+',select,[role=checkbox],[role=radio],[role=switch],[role=tab]'
const modal='dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]'
const blocked=[
  '[hidden]','[inert]','[aria-hidden=true]','[aria-readonly=true]','[aria-disabled=true]',':disabled','[readonly]',
  '[data-sensitive]','[data-private]','[data-secret]','[data-no-share]','[data-lpignore]','[contenteditable]','[is]',
  '[download]','[formaction]','[formtarget]','[popovertarget]','[commandfor]','[href]','[data-href]','[role=link]','[list]',
  'footer','#header','#wp-bee-panel','#wp-rail','#wp-launcher',
  '.wp-bee','.wp-assistant-action','.sensitive','.private','.confidential','.composer','.draft','.editor','.message-body','.chat',
].join(',')
const navigation='nav,aside,[role=navigation],[role=menu],#app-navigation'
const restricted=[
  /\b(?:send(?:ing)?|verstuur|versturen|verzend(?:en)?|publish|publiceer|publiceren|submit|post|execute|uitvoeren|install(?:eren)?|delete|remove|wissen|verwijder(?:en)?|erase|cancel|annuleren)\b/iu,
  /\b(?:share|sharing|delen|deel|invite|uitnodigen|download(?:en)?|upload(?:en)?|export(?:eren)?|checkout|pay(?:ment)?|betaal\w*|betalen|betaling\w*|billing|bank|iban|credit|card ?(?:number|holder|expiry)|kaartnummer|cc|cvc|cvv)\b/iu,
  /\b(?:log ?in|log ?out|sign ?in|sign ?out|inloggen|uitloggen|auth\w*|permissions?|machtigingen|rechten|privileges?|admin|settings|instellingen|privacy|private|personal|beveiliging|security|recovery|backup)\b/iu,
  /password|wachtwoord|credential|secret|token|apikey|security|betaling|creditcard|passcode|onetimecode/iu,
  /\b(?:[a-z]*key|2fa|mfa|otp|one time|pin(?:code)?|pass(?:word|code|wd)?s?|wachtwoord\w*|geheim\w*|secrets?|tokens?|credentials?|sleutel\w*|verification|verificatie\w*|reset)\b/iu,
  /\b(?:e ?mail(?:adres|address)?|username|gebruikersnaam|telefoon\w*|phone|address|adres|recipient|ontvanger|draft|composer)\b/iu,
  /\b(?:geheim\w*|priv[eé]|confidential|vertrouwelijk|ssn|bsn|passphrase|authorized|sign up|register|logout|beheer|beheerder|betalingen|kopen|koop|purchase|order now|attachment|bijlage\w*|uitnodig\w*|nodig uit|verstuur\w*|verzend\w*|unsend|submit|broadcast|forward|doorsturen|distribute|revoke|archive|archiveren|destroy|purge|trash|discard|weggooien|approve|goedkeuren|installeren|print|afdrukken|import|importeren|plakken|paste)\b/iu,
]
const unsafe=/[@<>\p{Cf}]|\b(?:https?|tel|mailto|data|blob|javascript|ftp|file|webcal|otpauth):|\/\/|\b[\w-]+\.\p{L}{2,}\b|\d{6,}|(?:\d[ -]?){12,}|[\w-]{32,}|\b(?:sk[-_]|ghp_|AKIA)[\w-]{10,}/iu
export function risk(s){
  const words=s.normalize('NFKC').replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[_-]/g,' ')
  return restricted.some(pattern=>pattern.test(words))
}
const clean=s=>s.normalize('NFKC').replace(/\s+/gu,' ').trim()
export const approved=s=>!!s&&s.length<=70&&!/\.\.\.|[“”]|^(?:\/|#\d)/.test(s)&&!unsafe.test(s)&&!risk(s)
const attributes=['name','id','class','title','aria-label','placeholder','autocomplete','inputmode','onclick','oninput','onchange','data-action','data-knop','data-command']
export const metadata=el=>attributes.some(k=>el.hasAttribute(k)&&risk(el.getAttribute(k)))
const opened=new WeakMap()
const filled=new WeakMap()

// Detect a repurposed control (including the same option element receiving a
// new value) without reading, serialising or comparing any control values.
const identities=new WeakMap()
let sequence=0
export function identity(el){
  if(!el)return 0
  let entry=identities.get(el)
  if(!entry){
    const observer=new MutationObserver(()=>{entry.id=++sequence})
    observer.observe(el,{attributes:true,attributeFilter:['id','name','form','type','role','value','label','aria-controls','aria-labelledby','aria-label','aria-pressed','aria-expanded','action','multiple','size','href','title','data-action','data-command','data-knop','data-id','data-opsteller']})
    entry={observer,id:++sequence}
    identities.set(el,entry)
  }
  if(entry.observer.takeRecords().length)entry.id=++sequence
  return entry.id
}

// A draft field must survive insertions such as a newly enabled Save button.
// Only opaque numbers cross the bridge. A new editor, form, input or option
// gets a fresh ID even when it has exactly the same visible label.
const editorIds=new WeakMap()
const optionIds=new WeakMap()
export function draftFieldId(scope,target,operation){
  if(!scope||!target)return
  if(!scope.nodeType&&!editorIds.has(scope))editorIds.set(scope,++sequence)
  const form=scope.nodeType?identity(scope):editorIds.get(scope)
  // Vue writes an option's value again on each render. A typed editor
  // already binds its action to the exact choice. Invalidate on a changed
  // binding or a new node without reading or sending the option value.
  let id
  if(!scope.nodeType&&target.localName==='option'&&operation){
    if(optionIds.get(target)?.operation!==operation)optionIds.set(target,{operation,id:++sequence})
    id=optionIds.get(target).id
  }else id=identity(target)
  return 'field_'+form+'_'+id
}

function allowedRoot(doc,root){
  if(doc.hidden||!root?.isConnected||root.ownerDocument!==doc||root.closest(blocked)||metadata(root)||root.matches('[role=alertdialog]'))return false
  for(const el of doc.querySelectorAll(modal)){
    if(el!==root&&el.getClientRects().length&&doc.defaultView.getComputedStyle(el).visibility!=='hidden')return false
  }
  if(!root.closest(modal))return true
  return root.matches(modal)&&ordinaryContext(root)
}

export function ordinaryContext(form){
  if(metadata(form)||form.hasAttribute('target')||form.hasAttribute('onsubmit'))return false
  if(form.hasAttribute('action')){
    try{
      const url=new URL(form.action)
      if(url.origin!==form.ownerDocument.location.origin||url.username||url.password||risk(decodeURIComponent(url.pathname+url.search+url.hash)))return false
    }catch{return false}
  }
  if(form.querySelector('input[type=password],input[type=file],input[type=email],input[type=tel],input[type=submit],input[type=image],[autocomplete*=password i],[autocomplete^="cc-"],[autocomplete*=one-time-code i],[data-secret],[data-sensitive],[data-private],[data-no-share],[data-lpignore],[contenteditable],[onclick],[oninput],[onchange],[formaction],[formtarget]'))return false
  let left=200
  for(const item of form.querySelectorAll('input:not([type=hidden]),textarea,select,button,legend,h1,h2,h3,h4,h5,h6,[role=heading]')){
    if(--left<0)return false
    // An ordinary secondary Cancel button is never itself a candidate.
    if(item.matches('button[type=button]')&&/^(?:Cancel|Annuleren)$/i.test(item.innerText?.trim()))continue
    if(metadata(item)||item.hasAttribute('formaction'))return false
    if(!item.matches('input,textarea,select')&&!item.querySelector('input,textarea,select,[contenteditable]')&&
      item.getClientRects().length&&risk(item.innerText||''))return false
  }
  return true
}

function ordinaryForm(el,cache){
  const form=el.form||el.closest('form,[role=form]')
  if(!form)return true
  if(!form.contains(el))return false
  if(!cache)return ordinaryContext(form)
  if(!cache.has(form))cache.set(form,ordinaryContext(form))
  return cache.get(form)
}

function reaches(el,x,y){
  let doc=el.ownerDocument
  if(doc.elementFromPoint(x,y)!==el)return false
  while(doc.defaultView!==window){
    const frame=doc.defaultView.frameElement
    if(!frame)return false
    const box=frame.getBoundingClientRect()
    x+=box.left+frame.clientLeft
    y+=box.top+frame.clientTop
    doc=frame.ownerDocument
    if(doc.elementFromPoint(x,y)!==frame)return false
  }
  return true
}

function legible(el,box,css=el.ownerDocument.defaultView.getComputedStyle(el)){
  const hidden=/^(?:transparent|rgba\(.*?, 0\))$/
  if(!box.width||!box.height||parseFloat(css.fontSize)<7||Number(css.opacity)<.15||css.visibility!=='visible'||
    hidden.test(css.color)||hidden.test(css.webkitTextFillColor)||css.clipPath!=='none'||css.webkitTextSecurity&&css.webkitTextSecurity!=='none')return false
  const x=box.left+box.width/2,y=box.top+box.height/2
  return reaches(el,x,y)&&reaches(el,Math.ceil(box.left)+1,y)&&reaches(el,Math.floor(box.right)-2,y)&&
    reaches(el,x,y-box.height/4)&&reaches(el,x,y+box.height/4)
}

// Walk only static captions. A wrapping label may contain a select, a text
// field or a textarea with a draft. Never read a wrapper's whole innerText.
export function caption(el,field,{root,read,visible}){
  if(!el||!root.contains(el)||el.closest(blocked)||!visible(el)||
    el.closest('input,textarea,select,option,output,[role=textbox],code,pre,blockquote'))return ''
  const range=el.ownerDocument.createRange()
  let text='',left=40
  function visit(parent){
    for(const node of parent.childNodes){
      if(--left<0)return false
      if(node===field||node.nodeType===8)continue
      if(node.nodeType===1){
        if(node.matches('svg'))continue
        if(!node.matches('span,strong,b,i,em,small,u,abbr')||node.matches(blocked)||!visible(node)||!visit(node))return false
      }else if(node.nodeType===3){
        if(node.data.trim()){
          range.selectNodeContents(node)
          const boxes=Array.from(range.getClientRects())
          if(!boxes.length||!boxes.every(box=>legible(parent,box)))return false
        }
        text+=node.data
      }else return false
    }
    return true
  }
  if(!visit(el))return ''
  const name=clean(text)
  if(!approved(name))return ''
  if(!el.closest('form')&&(!field||!el.contains(field))&&read(el,72)!==name)return ''
  return name
}

// Name attributes are metadata of a rendered control only. Never follow a
// reference to a hidden field, read its value or prefer metadata over text.
export function accessibleName(el,api){
  const refs=el.getAttribute('aria-labelledby')
  if(refs){
    const ids=refs.trim().split(/\s+/)
    if(ids.length>3)return ''
    const names=ids.map(id=>caption(el.ownerDocument.getElementById(id),el,api))
    if(!names.every(Boolean))return ''
    const name=names.join(' ')
    return approved(name)?name:''
  }
  const raw=el.getAttribute('aria-label')||el.getAttribute('title')||''
  const name=clean(raw)
  return approved(name)?name:''
}

function fieldName(el,api){
  const doc=el.ownerDocument
  const ids=el.getAttribute('aria-labelledby')
  const labels=Array.from(el.labels||[])
  const names=[]
  if(ids){
    const refs=ids.trim().split(/\s+/)
    if(refs.length>3)return ''
    const parts=refs.map(id=>caption(doc.getElementById(id),el,api))
    if(!parts.every(Boolean))return ''
    names.push(parts.join(' '))
  }
  if(labels.length){
    if(labels.length>3)return ''
    const parts=labels.map(label=>caption(label,el,api))
    if(!parts.every(Boolean))return ''
    names.push(parts.join(' '))
  }
  if(!el.matches('input,select,textarea')){
    // A switch can be drawn as a knob with a separate visible caption.
    // If it also has text of its own both descriptions must agree.
    const iconOnly=Array.from(el.childNodes).every(node=>node.nodeType===8||
      node.nodeType===3&&!node.data.trim()||node.nodeType===1&&node.matches('svg,span:empty,span:has(> svg:only-child)')&&!node.innerText?.trim())
    if(!iconOnly)names.push(caption(el,el,api))
  }
  if(api.enhanced&&!ids&&el.hasAttribute('aria-label'))names.push(accessibleName(el,api))
  if(names.length)return names.every(name=>name===names[0])?names[0]:''
  if(!el.matches(':placeholder-shown'))return api.enhanced?accessibleName(el,api):''
  const css=doc.defaultView.getComputedStyle(el,'::placeholder')
  const text=clean(el.placeholder)
  const name=api.enhanced&&el.matches('input[type=search]')?text.replace(/\s*\.\.\.$/,''):text
  if(!approved(name)||!legible(el,el.getBoundingClientRect(),css))return ''
  const ctx=doc.createElement('canvas').getContext('2d')
  if(!ctx)return ''
  ctx.font=css.font||[css.fontStyle,css.fontWeight,css.fontSize,css.fontFamily].join(' ')
  const style=doc.defaultView.getComputedStyle(el)
  return ctx.measureText(text).width<=el.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)?name:''
}

export function empty(el){
  if(el.localName==='textarea')return !el.textLength
  if(el.required)return el.validity.valueMissing
  if(el.hasAttribute('placeholder'))return el.matches(':placeholder-shown')
  // Native validation on a detached shallow clone answers only “empty?”.
  // Never query .value or change required/placeholder in the live app.
  const probe=el.cloneNode(false)
  probe.required=true
  return probe.validity.valueMissing
}

export function closeFields(doc){
  filled.delete(doc)
  opened.get(doc)?.close()
}

export function consumeFields(scope){
  const proofs=filled.get(scope.ownerDocument)
  if(proofs)for(const field of scope.querySelectorAll('input,textarea,select'))proofs.delete(field)
}

function expand(el,valid,visible){
  const doc=el.ownerDocument,w=doc.defaultView,host=w.frameElement?.ownerDocument
  opened.get(doc)?.close()
  el.focus({preventScroll:true})
  if(doc.activeElement!==el||!valid())return false
  const size=el.getAttribute('size'),styled=el.hasAttribute('style')
  const styles=['height','max-height'].map(k=>[k,el.style.getPropertyValue(k),el.style.getPropertyPriority(k)])
  const controller=new w.AbortController()
  const capture={capture:true,signal:controller.signal}
  function close(){
    if(opened.get(doc)?.close!==close)return
    opened.delete(doc)
    controller.abort()
    w.clearTimeout(timer)
    if(el.getAttribute('size')==='5'){
      if(size===null)el.removeAttribute('size')
      else el.setAttribute('size',size)
    }
    for(const [key,value,priority,applied] of styles){
      if(el.style.getPropertyValue(key)===applied&&el.style.getPropertyPriority(key)==='important')el.style.setProperty(key,value,priority)
    }
    if(!styled&&!el.getAttribute('style'))el.removeAttribute('style')
  }
  function outside(target){
    if(!el.contains(target)&&!target?.closest?.('#wp-bee-panel')&&target!==w.frameElement)close()
  }
  const timer=w.setTimeout(close,120000)
  opened.set(doc,{el,close})
  el.size=5
  for(const item of styles){
    el.style.setProperty(item[0],item[0]==='height'?'auto':'min(180px, 35vh)','important')
    item.push(el.style.getPropertyValue(item[0]))
  }
  for(const d of [doc,host].filter(Boolean)){
    d.addEventListener('keydown',event=>{if(event.key==='Escape')close()},capture)
    for(const event of ['pointerdown','focusin'])d.addEventListener(event,e=>outside(e.target),capture)
    d.addEventListener('visibilitychange',()=>{if(d.hidden)close()},capture)
  }
  el.addEventListener('blur',event=>{
    if(event.relatedTarget)outside(event.relatedTarget)
    else w.setTimeout(()=>outside(host&&host.activeElement!==w.frameElement?host.activeElement:doc.activeElement),0)
  },capture)
  el.addEventListener('change',close,capture)
  w.addEventListener('pagehide',close,capture)
  if(!visible(el)||!rows(el).size){close();return false}
  return true
}

// Native dropdowns are not DOM surfaces. Only hit-test a rendered list box,
// never inspect select.options or the captions of hidden/offscreen rows.
function rows(el){
  const found=new Set()
  if(el.size<=1)return found
  const rect=el.getBoundingClientRect(),doc=el.ownerDocument
  const x=rect.left+rect.width/2,end=Math.min(rect.bottom,doc.defaultView.innerHeight)
  for(let y=Math.max(0,rect.top)+1;y<end&&found.size<30;y+=5){
    const row=doc.elementFromPoint(x,y)
    if(row?.localName==='option'&&row.closest('select')===el)found.add(row)
  }
  return found
}

function optionName(el,row,visible){
  if(el.size<=1||row.closest('select')!==el||row.closest(blocked)||!visible(row)||metadata(row))return ''
  const r=row.getBoundingClientRect(),box=el.getBoundingClientRect()
  if(r.top<box.top+el.clientTop-.5||r.bottom>box.top+el.clientTop+el.clientHeight+.5||
    row.scrollWidth>row.clientWidth+1||!legible(row,r))return ''
  const name=clean(row.label)
  return approved(name)?name:''
}

function state(el){
  if(el.matches(checks))return el.indeterminate?null:el.checked
  const value=el.getAttribute(el.matches('[role=tab]')?'aria-selected':'aria-checked')
  return value==='true'?true:value==='false'?false:null
}

function describe(el,api,forms){
  const {root,visible}=api
  if(!root.contains(el)||!el.matches(fields)||el.closest(blocked)||!api.enhanced&&el.closest(navigation)||
    el.matches('[onclick],[oninput],[onchange]')||!visible(el)||metadata(el)||!ordinaryForm(el,forms))return ''
  if(el.matches('input,textarea')&&!el.matches(textFields+','+checks))return ''
  if(el.matches(textFields)&&el.matches('[autocomplete]:not([autocomplete=on i],[autocomplete=off i]),[inputmode]:not([inputmode=text i],[inputmode=search i])'))return ''
  if(el.matches('button[type=submit],button[type=reset]')||el.matches('button')&&el.form&&el.type!=='button'||el.parentElement.closest('button,[role=button]'))return ''
  if(!el.matches('input,textarea,select')&&(!el.matches('button,span,div,li')||el.closest('label')||
    el.querySelector('button,a,input,select,textarea,[contenteditable]')))return ''
  for(let n=el.parentElement;n&&n!==root;n=n.parentElement)if(metadata(n))return ''
  if(el.matches(textFields)&&(!empty(el)||el.maxLength===0))return ''
  const name=fieldName(el,api)
  return approved(name)?name:''
}

export const safeFieldValue=value=>typeof value==='string'&&value.trim()&&value.length<=500&&
  !/[\p{Cc}]/u.test(value)&&!unsafe.test(value.normalize('NFKC'))&&!risk(value)

// Keep a local proof for this sharing session only. A changed field, even
// one changed by the app without an input event, cannot inherit that proof.
function revoke(event){
  const field=event.currentTarget
  filled.get(field.ownerDocument)?.delete(field)
}
function mark(el,unchanged){
  const doc=el.ownerDocument
  if(!filled.has(doc))filled.set(doc,new WeakMap())
  const map=filled.get(doc)
  const record={stamp:++sequence,field:identity(el),form:identity(el.form),unchanged}
  map.set(el,record)
  el.addEventListener('input',revoke,{once:true})
}

export function writeEmpty(el,value,valid,track=false,signal){
  if(!safeFieldValue(value)||el.maxLength>=0&&value.length>el.maxLength||!valid()||!empty(el))return false
  el.focus({preventScroll:true})
  const doc=el.ownerDocument,w=doc.defaultView
  if(doc.activeElement!==el||!valid()||!empty(el))return false
  const type=el.localName==='textarea'?w.HTMLTextAreaElement:w.HTMLInputElement
  const property=Object.getOwnPropertyDescriptor(type.prototype,'value')
  property.set.call(el,value)
  el.dispatchEvent(new w.Event('input',{bubbles:true}))
  const unchanged=()=>property.get.call(el)===value
  if(signal?.aborted||!unchanged())return false
  if(track&&el.isConnected)mark(el,unchanged)
  return true
}

// Never serialise a field value. Bind a form button only to the same fields
// filled in this session or untouched defaults for checks and single selects.
export function formBinding(form,visible){
  if(!ordinaryContext(form)||form.matches('[action],[target],[novalidate],[onsubmit]')||
    form.querySelector('[form],[formnovalidate],[formmethod],[formenctype],[formaction],[formtarget],input[type=hidden],input:invalid,textarea:invalid,select:invalid,[role=textbox],object,iframe,embed'))return ''
  if(form.matches('form')){
    const type=form.ownerDocument.defaultView.HTMLFormElement
    const elements=Object.getOwnPropertyDescriptor(type.prototype,'elements').get.call(form)
    if(Array.from(elements).some(field=>!form.contains(field)))return ''
  }
  const proof=[identity(form)]
  let owned=0,left=25
  for(const field of form.querySelectorAll('input,textarea,select')){
    if(--left<0||!field.matches(textFields+','+checks+',select')||field.closest(blocked)||!visible(field))return ''
    const record=filled.get(form.ownerDocument)?.get(field)
    if(record){
      if(record.field!==identity(field)||record.form!==identity(field.form)||!record.unchanged())return ''
      proof.push(record.stamp)
      owned++
    }else if(field.matches(textFields)){
      if(!empty(field))return ''
      proof.push(identity(field))
    }else if(field.matches(checks)){
      if(field.indeterminate||field.checked!==field.defaultChecked)return ''
      proof.push(identity(field),field.checked)
    }else{
      const selected=field.selectedOptions[0]
      if(field.multiple||!selected||!selected.defaultSelected&&field.selectedIndex!==0)return ''
      proof.push(identity(field),identity(selected))
    }
  }
  return owned?proof.join('.'):''
}

export function fieldActions({doc},api){
  const {root,visible,add}=api
  if(!allowedRoot(doc,root))return
  const forms=new Map()
  let budget=180,count=0
  for(const el of root.querySelectorAll(fields)){
    if(--budget<0||count>=50)break
    if(api.claimed?.(el)||api.accept&&!api.accept(el))continue
    const name=describe(el,api,forms)
    if(!name)continue
    const key=()=>[identity(root),identity(el.form),identity(el)].join('.')
    function offer(label,action,check,apply,kind='activate'){
      if(label.length>100||count++>=50)return
      const binding=key()+'.'+action
      let used=false
      const fieldScope=kind==='fill'?el.form||el.closest('[role=form]')||root:null
      add(el,label,{kind,binding,fieldScope,mutation:true,unknown:true,run:async(value,signal)=>{
        const valid=()=>!signal?.aborted&&allowedRoot(doc,root)&&(!api.guard||api.guard(el))&&
          binding===key()+'.'+action&&describe(el,api)===name&&check()
        if(used||kind==='activate'&&value!==undefined||!valid())return false
        used=true
        const result=await apply(value,valid,signal)
        return result===true&&!signal?.aborted
      }})
    }
    if(el.matches('select')){
      if(el.size<=1){
        offer(t('Keuzes voor {name} tonen',{name}),'show',()=>el.size<=1,(_,valid)=>expand(el,valid,visible))
        continue
      }
      if(opened.get(doc)?.el===el){
        offer(t('Keuzes voor {name} sluiten',{name}),'close',()=>opened.get(doc)?.el===el,()=>{opened.get(doc)?.close();return true})
      }
      for(const row of rows(el)){
        const option=optionName(el,row,visible)
        if(!option||row.selected&&!el.multiple)continue
        const selected=row.selected,id=identity(row)
        const label=selected?t('“{option}” deselecteren voor {name}',{option,name}):t('Kies “{option}” voor {name}',{option,name})
        offer(label,'choose.'+id+'.'+selected,()=>identity(row)===id&&optionName(el,row,visible)===option&&row.selected===selected,(_,__,signal)=>{
          row.selected=!selected
          if(row.selected===selected)return false
          const Event=doc.defaultView.Event
          el.dispatchEvent(new Event('input',{bubbles:true}))
          if(el.isConnected&&!signal?.aborted)el.dispatchEvent(new Event('change',{bubbles:true}))
          if(api.enhanced&&!el.multiple&&el.isConnected&&!signal?.aborted)mark(el,()=>row.closest('select')===el&&identity(row)===id&&row.selected)
          return true
        })
      }
    }else if(el.matches(textFields)){
      offer(t('Invullen · {name}',{name}),'input',()=>empty(el),(value,valid,signal)=>writeEmpty(el,value,valid,api.enhanced,signal),'fill')
    }else{
      const checked=state(el),tab=el.matches('[role=tab]'),radio=el.matches('input[type=radio],[role=radio]')
      if(checked===null||checked&&(tab||radio))continue
      const label=tab?t('Tabblad “{name}” openen',{name}):radio?t('Kies “{name}”',{name}):el.matches('[role=switch]')?
        checked?t('“{name}” uitschakelen',{name}):t('“{name}” inschakelen',{name}):
        checked?t('“{name}” uitvinken',{name}):t('“{name}” aanvinken',{name})
      offer(label,'click.'+checked,()=>state(el)===checked,async(_,__,signal)=>{
        el.click()
        await Promise.resolve()
        if(api.enhanced&&el.matches(checks)&&el.isConnected&&!signal?.aborted&&state(el)===!checked)mark(el,()=>state(el)===!checked)
        return state(el)===!checked
      })
    }
  }
}
