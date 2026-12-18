// SPDX-License-Identifier: AGPL-3.0-or-later
import {t} from '../i18n.js'

// Pick actual scroll containers under the visible app. Neither the command nor
// its reply contains a CSS selector, a coordinate, a node ID or a destination.
const excluded='input,textarea,select,iframe,object,embed,[contenteditable],pre,code,[data-no-share],[data-private],[data-sensitive],[data-secret],#wp-bee-panel,#wp-rail,#header,.composer,.draft'
const region='main,#wp-workspace,#content-vue,#content,[role=main],.app-content'
const identities=new WeakMap()
let count=0
function id(el){
  if(!identities.has(el))identities.set(el,++count)
  return identities.get(el)
}

export function scrollActions({doc},{add,visible},modal){
  const win=doc.defaultView
  const root=modal||doc.querySelector('#wp-workspace:has(> main),#content-vue,#content,main,[role=main]')
  if(!root)return
  const surfaces=new Map()
  const content=modal?.querySelector('.pl-dialog-content,.wt-fields')
  if(content&&content.clientHeight>=75&&content.scrollHeight>content.clientHeight+3&&visible(content)){
    surfaces.set(content,{anchor:content,vertical:true,horizontal:false})
  }
  const rect=root.getBoundingClientRect()
  const left=Math.max(0,rect.left),top=Math.max(0,rect.top)
  const width=Math.min(rect.right,win.innerWidth)-left,height=Math.min(rect.bottom,win.innerHeight)-top
  if(width<90||height<75)return
  for(const x of [.55,.25,.8])for(const y of [.5,.2,.8]){
    const target=doc.elementFromPoint(left+width*x,top+height*y)
    if(!target||!root.contains(target)||target.closest(excluded))continue
    for(let n=target;n;n=n.parentElement){
      if(n.closest(excluded)||modal&&!modal.contains(n))break
      const isWindow=n===doc.scrollingElement&&!modal
      const overflow=win.getComputedStyle(n)
      const vertical=n.clientHeight>=75&&n.scrollHeight>n.clientHeight+3&&(isWindow||/^(auto|scroll|overlay)$/.test(overflow.overflowY))
      const horizontal=n.clientWidth>=100&&n.scrollWidth>n.clientWidth+3&&(isWindow||/^(auto|scroll|overlay)$/.test(overflow.overflowX))
      if(!vertical&&!horizontal)continue
      if(!modal&&!isWindow&&!n.closest(region))break
      const anchor=!isWindow&&visible(n)?n:target
      if(!surfaces.has(n)&&!anchor.matches('a,button')&&visible(anchor))surfaces.set(n,{anchor,vertical,horizontal})
      break
    }
  }
  let index=0
  for(const [box,{anchor,vertical,horizontal}] of surfaces){
    if(++index>3)break
    const state=()=>[id(box),box.scrollTop,box.scrollLeft,box.clientHeight,box.clientWidth,box.scrollHeight,box.scrollWidth].join('/')
    const before=state()
    const offer=(caption,axis,step)=>{
      const offset=axis==='top'?box.scrollTop:box.scrollLeft
      const size=axis==='top'?box.clientHeight:box.clientWidth
      const extent=axis==='top'?box.scrollHeight:box.scrollWidth
      const to=Math.max(0,Math.min(extent-size,offset+step*Math.floor(size*.8)))
      if(Math.abs(to-offset)<1)return
      const label=surfaces.size===1?caption:t('{direction} · gebied {number}',{direction:caption,number:index})
      add(anchor,label,{scroll:true,binding:before+'/'+axis+'/'+step,run:()=>{
        if(!box.isConnected||!visible(anchor)||state()!==before)return false
        box.scrollTo({[axis]:to,behavior:'instant'})
        return (axis==='top'?box.scrollTop:box.scrollLeft)!==offset
      }})
    }
    if(vertical){
      offer(t('Omlaag scrollen'),'top',1)
      offer(t('Omhoog scrollen'),'top',-1)
    }
    if(horizontal&&win.getComputedStyle(box).direction!=='rtl'){
      offer(t('Naar rechts scrollen'),'left',1)
      offer(t('Naar links scrollen'),'left',-1)
    }
  }
}
