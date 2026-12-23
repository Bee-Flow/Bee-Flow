// SPDX-License-Identifier: AGPL-3.0-or-later
import { generateUrl } from '@nextcloud/router'
import { getRequestToken } from '@nextcloud/auth'
import { local, moduleId } from '../shell-dom'
import { beeEntry } from '../bee-text.js'
import { connectBee } from './bee'

export const apiVersion = 1

async function editorRequest(kind,id,name,signal){
  if(!/^[1-9]\d{0,18}$/.test(id)||!name||!['editor','document'].includes(kind))return
  const excerpt=kind==='document'
  const response=await fetch(generateUrl('/apps/onespace_beeflow/'+kind+'/{id}',{id}),{
    credentials:'same-origin',mode:'same-origin',cache:'no-store',redirect:'error',signal,
    headers:{Accept:'application/json','Content-Type':'application/json',requesttoken:getRequestToken()},
    method:excerpt?'POST':'GET',body:excerpt?JSON.stringify({name}):undefined,
  })
  if(!response.ok)return
  const result=await response.json()
  if(excerpt)return result
  // false is an authorised read-only editor. Missing or mismatched
  // capabilities must not initialise an Office selection channel.
  if(result?.name===name&&typeof result.editable==='boolean')return result.editable
}
const documentAccess=(...args)=>editorRequest('editor',...args)
const documentExcerpt=(...args)=>editorRequest('document',...args)
async function documentRequest({fileId,name,etag,ext},bytes,signal){
  if(!/^[1-9]\d{0,18}$/.test(fileId)||!name||!['docx','xlsx','pptx'].includes(ext))return
  const url=new URL(generateUrl('/apps/onespace_beeflow/documents/{id}/'+(bytes?'copy':'content'),{id:fileId}),location.href)
  const headers={requesttoken:getRequestToken()}
  let body
  if(bytes){
    body=new FormData()
    body.set('name',name)
    body.set('etag',etag)
    body.set('file',new Blob([bytes],{type:'application/octet-stream'}),'version.'+ext)
    headers.Accept='application/json'
  }else url.searchParams.set('name',name)
  const response=await fetch(url,{headers,method:bytes?'POST':'GET',body,signal,
    cache:'no-store',credentials:'same-origin',mode:'same-origin',redirect:'error',referrerPolicy:'no-referrer'})
  if(!response.ok)return {status:response.status}
  if(bytes){
    const {fileId,name}=await response.json()
    return {fileId,name,status:response.status}
  }
  if(Number(response.headers.get('Content-Length'))>14*1024*1024)return {status:413}
  return {etag:response.headers.get('ETag'),bytes:await response.arrayBuffer()}
}

// Keep all document reads and writes in the optional adapter. Only the
// shell owns the panes. Resolve the current surface again on every call.
export function connect({state,apps,isLive,openSharedApp,current,onRestore}) {
  const {user}=state
  function activeSurface(){
    const {entry,activeKey,topKey,frame,allowShell}=current()
    if(!allowShell)return null
    const app=entry?.app
    const info=apps.get(app)
    if(!info||info.external||!local(info.href)||!/^[a-zA-Z0-9_-]{1,64}$/.test(app)||
      /^(?:assistant|settings|personal|admin|passwords?|passman|beeflow_link|beeflow_native|app_api|app_api_bee_flow_.+)$/i.test(app))return null
    try{
      const doc=activeKey===topKey?document:isLive(frame)?frame.contentDocument:null
      if(!doc||doc.location.origin!==location.origin||doc.body?.id!=='body-user')return null
      const nav=doc.defaultView._nc_initial_state?.get('#initial-state-onespace-navigation')
      if(nav?.user!==user||!beeEntry(nav))return null
      const id=doc.body.dataset.wpApp
      const registered=state.apps.find(a=>a.id===app)?.app
      const match=activeKey==='document'?['files','eurooffice','richdocuments'].includes(id):
        activeKey===info.key&&(id===activeKey||id===registered)
      if(!match||doc.location.origin!==location.origin)return null
      const route=decodeURIComponent(doc.location.pathname+doc.location.search+doc.location.hash)
      if(/(?:^|[/?#=&])(?:settings|admin|security|passwords?|login|logout|oauth2?|auth|authorize|recovery|tokens?|credentials?|twofactor|resetpassword|passman)(?:$|[/?#=&])/i.test(route))return null
      // Only a local identity check. Never include a path or URL in page data.
      const key=app+'|'+(entry.path||'')+'|'+(id===moduleId?'':doc.location.href)
      return {app,label:info.name,doc,key,apps,documentAccess,documentExcerpt,
        openApp:openSharedApp}
    }catch{return null}
  }
  return connectBee(state,activeSurface,onRestore,documentRequest)
}
