// SPDX-License-Identifier: AGPL-3.0-or-later
import {available,clip,describe,displayText,drawings,objectAt,ref} from './presentation.js'

function hex(r,g,b){
  return [r,g,b].every(n=>Number.isInteger(n)&&n>=0&&n<=255)?
    '#'+[r,g,b].map(n=>n.toString(16).padStart(2,'0')).join('').toUpperCase():''
}
export function fillColor(fill){
  const rgb=fill?.fill?.color?.color?.RGBA
  return rgb?hex(rgb.R,rgb.G,rgb.B):''
}
export function fontColor(run){
  const pr=run.Run.Pr
  return fillColor(pr.Unifill)||hex(pr.Color?.r,pr.Color?.g,pr.Color?.b)
}
export const background=slide=>fillColor(slide.Slide.cSld.Bg?.bgPr?.Fill)

function details(index,item){
  const line=item.lines?.find(l=>l.text.trim()),run=line?.runs.find(r=>r.text.trim())?.run
  const fill=item.type==='shape'&&fillColor(item.raw.spPr?.Fill)
  const info=[]
  const kind=item.raw.getPresetGeom?.()
  if(['roundRect','ellipse','triangle','rightArrow','diamond'].includes(kind))info.push(kind)
  if(item.type==='chart'){
    const chart=item.d.GetChartType()
    if(['bar','horizontalBar','lineNormal','pie'].includes(chart)){
      info.push(({bar:'column',horizontalBar:'bar',lineNormal:'line',pie:'pie'})[chart])
    }
  }
  if(run){
    const size=run.GetFontSize()
    if(size)info.push(size/2+'pt')
    if(run.GetBold())info.push('bold')
    if(run.GetItalic())info.push('italic')
    if(fontColor(run))info.push(fontColor(run))
    if(line.para.GetJc())info.push(line.para.GetJc())
  }
  if(fill)info.push('fill '+fill)
  if(item.rows)info.push(item.rows.length+' rows')
  return describe(index,item,240)+(info.length?' | '+info.join(' '):'')
}

// Both the reply and the work per request are bounded. Walking the physical
// slide index preserves stable references across hidden slides and pages.
export function inspect({builder,presentation,index,count},edit){
  const result=[]
  let length=0,work=0
  function push(value){
    const line=clip(value,360)
    if(result.length>=21||length+line.length>4070)return false
    length+=line.length
    result.push(line)
    return true
  }
  function more(start,object,offset){
    result.push('next start='+start+(object?' object='+object:'')+(offset?' offset='+offset:''))
    return result
  }
  const start=edit.start??1
  if(edit.mode==='slides'||edit.mode==='find'){
    if(start>count)return null
    const search=edit.mode==='find',q=edit.query?.toLowerCase()
    for(let i=start-1;i<count;i++){
      if(i>=start+127)return more(i+1)
      const slide=presentation.GetSlideByIndex(i)
      if(!available(slide))continue
      const tree=drawings(slide)
      const first=search&&i===start-1?edit.object??1:1
      let title=''
      for(let j=first;j<=(search?tree.length:Math.min(tree.length,16));j++){
        if(++work>512)return more(i+1,search?j:undefined)
        const item=objectAt(builder,slide,j)
        if(!item?.text.trim())continue
        const text=item.text.replace(/\s+/gu,' ').trim()
        if(!search){title=' · '+clip(text,140);break}
        const pos=text.toLowerCase().indexOf(q)
        if(pos<0)continue
        const excerpt=pos>68?'…'+text.slice(pos-64).replace(/^[\uDC00-\uDFFF]/,''):text
        if(!push(ref(i,j)+' = '+clip(excerpt,260)))return more(i+1,j)
      }
      if(!search&&!push(ref(i)+title))return more(i+1)
    }
  }else{
    const i=edit.slide===undefined?index:edit.slide-1
    if(i>=count)return null
    const slide=presentation.GetSlideByIndex(i)
    if(!available(slide))return null
    const tree=drawings(slide)
    if(edit.object){
      const item=objectAt(builder,slide,edit.object)
      if(!item)return null
      const text=displayText(item)
      let pos=edit.offset??0
      if(pos>text.length||/[\uDC00-\uDFFF]/.test(text[pos]||''))return null
      while(pos<text.length){
        let size=Math.min(320,text.length-pos)
        if(/[\uD800-\uDBFF]/.test(text[pos+size-1]))size--
        if(!push(ref(i,edit.object)+' ['+pos+'] '+text.slice(pos,pos+size)))return more(start,edit.object,pos)
        pos+=size
      }
    }else{
      if(start>Math.max(1,tree.length))return null
      if(edit.mode==='objects')push(ref(i)+' · x,y,w,h %'+(background(slide)?' · background '+background(slide):''))
      for(let j=start;j<=tree.length;j++){
        if(++work>256)return more(j)
        const item=objectAt(builder,slide,j)
        if(!item)continue
        if(edit.mode==='text'){
          if(item.text&&!push(ref(i,j)+' = '+displayText(item)))return more(j)
        }else if(!push(details(i,item)))return more(j)
      }
    }
  }
  return result.length?result:['No visible matches']
}
