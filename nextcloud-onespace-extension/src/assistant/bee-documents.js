// SPDX-License-Identifier: AGPL-3.0-or-later
import {button,icon,node} from '../shell-dom'
import {t} from '../i18n.js'
import {contentEditor} from './bee-office-content.js'
import {officeSurface} from './bee-office.js'
import {viewerSurface} from './bee-viewer.js'

// Files and screen text have deliberately separate lifetimes. OneSpace owns
// the file ID, version, personal destination and transfer. None of the four
// may be supplied by a chat, a file attachment or text on the page.
const maxSize=14*1024*1024
const token=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
const identifier=value=>typeof value==='string'&&/^[a-f0-9]{32}$/.test(value)
const zip=value=>value instanceof ArrayBuffer&&value.byteLength>=30&&value.byteLength<=maxSize&&new DataView(value).getUint32(0)===0x504b0304
const format=name=>typeof name==='string'&&name.length<256&&name.trim()===name&&!name.startsWith('.')&&
  !/[\\/:<>|"?*\p{C}]/u.test(name)&&name.match(/\.(docx|xlsx|pptx)$/i)?.[1]?.toLowerCase()
const keys=(data,allowed)=>Object.keys(data).every(k=>allowed.includes(k))

export function documentSource(owner){
  if(!owner||!['files','office','eurooffice','richdocuments'].includes(owner.app)||document.hidden)return null
  const {doc,key,app}=owner
  const file=officeSurface(owner)||viewerSurface({...owner,screenSupport:true})
  const ext=format(file?.name)
  if(!ext||ext==='xlsx'||contentEditor(file,owner)||!/^[1-9]\d{0,18}$/.test(file.fileId)||!doc?.body)return null
  const {frame,root,name,fileId}=file
  return {doc,key,app,root:frame||root,frame,fileId,name,ext}
}

function same(a,b){
  return a&&b&&a.key===b.key&&a.app===b.app&&a.doc===b.doc&&a.root===b.root&&a.name===b.name&&a.fileId===b.fileId
}

function problem(status,copy=false){
  if(status===409)return t('Het origineel is intussen gewijzigd of verplaatst. Open de nieuwste versie in Office.')
  if(status===413)return t('Dit bestand is groter dan 14 MB. Je kunt wel een fragment delen.')
  if(status===422)return t('Dit bestand kan niet worden bewerkt. Controleer het formaat en de beveiliging van het bestand.')
  if(status===507)return t('Er is onvoldoende ruimte in je persoonlijke bestanden.')
  if(status===423)return t('Het bestand wordt nu opgeslagen. Probeer het zo opnieuw.')
  if(status===404||status===403)return t('Controleer of je dit bestand nog kunt openen en downloaden.')
  return copy?t('De kopie kon niet worden bevestigd. Controleer eerst je Bestanden.'):t('Het bestand kon niet worden geopend. Probeer het opnieuw.')
}

// The visible command is never added to pageControls. The user, not a
// provider-generated action, elects to attach the entire saved file.
export function documentEditor({surface,available,send,read,save,open,back,notify}){
  const area=node('div','wp-document')
  const launch=button(null,null,'wp-document-open')
  const symbol=node('span','wp-document-mark')
  const caption=node('span','wp-document-label')
  const name=node('strong')
  const detail=node('small')
  const context=node('span','wp-document-context')
  caption.append(detail,context)
  launch.append(symbol,caption,name)
  const info=node('p','wp-document-info',t('Je opent het hele opgeslagen bestand, ook verborgen inhoud. Na verzenden blijft de bijlage in de chat. Het origineel blijft intact.'))
  info.id='wp-document-info'
  launch.setAttribute('aria-describedby',info.id)
  const cancel=button(t('Annuleren'),null,'wp-document-cancel')
  area.append(launch,info,cancel)
  area.hidden=cancel.hidden=true
  const toolbar=node('div','wp-document-toolbar')
  const heading=node('strong')
  const exit=button(t('Terug naar Office'),null,'wp-document-back')
  exit.prepend(icon('angle'))
  toolbar.append(exit,heading)
  toolbar.hidden=true
  let source,link
  function ready(item){
    return link===item&&!item.controller.signal.aborted&&!document.hidden&&
      !document.body.classList.contains('wp-switching')&&item.root.isConnected
  }
  function attached(item){
    const owner=surface()
    if(!ready(item)||owner?.doc!==item.doc||owner.app!==item.app||owner.key!==item.key||!item.doc.body?.contains(item.root))return false
    if(!item.frame)return item.root===owner.doc.querySelector('#viewer')
    try{
      const wrapper=item.frame.contentWindow
      const editor=wrapper.OCA?.Eurooffice
      return wrapper.location.origin===location.origin&&item.frame===item.doc.querySelector('iframe#euroofficeFrame')&&
        item.idDocument===wrapper.document&&String(editor?.fileId)===item.fileId&&editor?.filePath?.split('/').pop()===item.name&&
        editor.currentUser?.uid===owner.doc.defaultView.OC?.getCurrentUser?.()?.uid
    }catch{return false}
  }
  function show(next,sharing=false){
    const busy=!!link
    if(!busy&&!same(source,next))source=next
    area.hidden=!source||link?.phase==='editing'
    launch.disabled=busy||!source||!available()
    cancel.hidden=!busy
    if(!source||area.hidden)return
    if(area.dataset.format!==source.ext){
      area.dataset.format=source.ext
      symbol.replaceChildren(icon('file-'+source.ext))
    }
    const action=busy?t('Bestand openen…'):t('Bewerken in Bee Flow')
    if(name.textContent!==action)name.textContent=action
    if(!busy){
      const note=sharing?t('Stopt delen en opent een privéchat'):t('Openen in een nieuwe privéchat')
      if(context.textContent!==note)context.textContent=note
    }
    if(detail.textContent!==source.name){
      detail.textContent=source.name
      launch.title=source.name
    }
  }
  function close(inform=true,restore=true){
    const item=link
    if(!item)return
    link=null
    item.controller.abort()
    clearTimeout(item.timer)
    if(inform&&item.offered)send({type:'onespace:document-close',id:item.id})
    toolbar.hidden=true
    heading.textContent=''
    show(null)
    if(restore)back(item.phase==='editing')
  }
  function fail(item,message){
    if(item!==link)return
    close()
    notify(message)
  }
  function clicked(e,el){
    if(!e.isTrusted||el.disabled||document.hidden||el.closest('[hidden],[inert]'))return false
    const box=el.getBoundingClientRect()
    return box.width>0&&box.height>0&&el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))
  }
  async function begin(e){
    if(!clicked(e,launch)||link||!available()||!same(source,documentSource(surface())))return
    const item=link={...source,id:token(),controller:new AbortController(),phase:'reading',requests:new Set()}
    if(item.frame)item.idDocument=item.frame.contentDocument
    const {signal}=item.controller
    show(item)
    notify('')
    item.timer=setTimeout(()=>fail(item,problem()),30000)
    const stop=()=>close()
    item.doc.defaultView.addEventListener('pagehide',stop,{signal})
    item.frame?.addEventListener('load',stop,{signal})
    try{
      const result=await read(item,signal)
      if(!attached(item)||!available()||!same(item,documentSource(surface())))return fail(item,t('Het geopende bestand is veranderd.'))
      if(!result||!zip(result.bytes)||!/^"[a-f0-9]{64}"$/.test(result.etag))return fail(item,problem(result?.status))
      // Only after validating both the response and the source, retire the
      // previous screen. A file never rides along on a page-tool request.
      item.etag=result.etag
      item.phase='opening'
      if(!open(item.name)||!attached(item))return fail(item,problem())
      item.offered=send({type:'onespace:document',id:item.id,name:item.name,bytes:result.bytes})
      if(!item.offered)fail(item,problem())
    }catch{fail(item,problem())}
  }
  async function copy(item,data){
    if(!keys(data,['version','id','type','requestId','bytes'])||!identifier(data.requestId)||
      item.phase!=='editing'||item.requests.has(data.requestId)||item.requests.size>=128)return
    const {requestId}=data
    item.requests.add(requestId)
    const reply=(status,name)=>send({type:'onespace:document-saved',id:item.id,requestId,status,...(name?{name}:{})})
    if(!attached(item)||toolbar.hidden||!document.body.classList.contains('wp-assistant-cover')){
      reply('stale')
      return close(false)
    }
    if(item.saving||!zip(data.bytes))return reply('failed')
    item.saving=true
    notify(t('Een kopie opslaan in je persoonlijke bestanden…'))
    let result
    try{result=await save(item,data.bytes,item.controller.signal)}catch{}
    item.saving=false
    if(item!==link)return
    if(!attached(item)){reply('stale');return close(false)}
    if(result?.status===201&&format(result.name)===item.ext&&result.name!==item.name&&
      /^[1-9]\d{0,18}$/.test(String(result.fileId))&&String(result.fileId)!==item.fileId){
      notify(t('Opgeslagen in Mijn bestanden als {name}',{name:result.name}))
      reply('saved',result.name)
    }else{
      notify(problem(result?.status,true))
      reply('failed')
    }
  }
  function receive(data){
    const item=link
    if(!item?.offered||data.version!==1||data.id!==item.id)return
    if(data.type==='bee-flow:document-close')return close(false)
    if(data.type==='bee-flow:document-save')return void copy(item,data)
    if(data.type!=='bee-flow:document-result'||item.phase!=='opening'||!keys(data,['type','version','id','status']))return
    if(data.status!=='accepted'||!attached(item)){
      return fail(item,data.status==='busy'?t('Rond je huidige chat of concept af en probeer het opnieuw.'):problem())
    }
    clearTimeout(item.timer)
    item.phase='editing'
    area.hidden=true
    toolbar.hidden=false
    heading.textContent=heading.title=item.name
    notify('')
  }
  launch.addEventListener('click',begin)
  cancel.addEventListener('click',e=>{if(clicked(e,cancel))close()})
  exit.addEventListener('click',e=>{if(clicked(e,exit))close()})
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden&&link&&link.phase!=='editing')close()
  })
  return {
    area,toolbar,receive,close,
    get active(){return !!link},
    get editing(){return link?.phase==='editing'},
    refresh(next,sharing){
      if(link){
        if(!document.hidden&&!attached(link))close()
        return
      }
      show(next,sharing)
    },
  }
}
