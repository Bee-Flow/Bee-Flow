// SPDX-License-Identifier: AGPL-3.0-or-later
import {safeText} from './operations.js'
import {fillColor,fontColor} from './inspect.js'

export const rgb=s=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16))
export const fill=(api,s)=>api.CreateSolidFill(api.CreateRGBColor(...rgb(s)))
export function ink(color){
  const [r,g,b]=rgb(color).map(c=>c<=10?c/3294.6:((c/255+.055)/1.055)**2.4)
  return .2126*r+.7152*g+.0722*b>.21?'#13283F':'#FFFFFF'
}

// Literal, case-sensitive replacement. Work in UTF-16 offsets while planning,
// then update complete runs with the native API. Text outside each match keeps
// its original formatting, including matches spanning more than one run.
export function planText(item,edit,range){
  if(edit.kind==='text')return edit.text===item.text?null:{text:edit.text}
  if(!item.lines)return null
  if(edit.kind==='selection'){
    if(!range?.text||item.text.slice(range.start,range.end)!==range.text)return null
    const text=item.text.slice(0,range.start)+edit.text+item.text.slice(range.end)
    return text!==item.text&&safeText(text.replaceAll('\n',' '),8192)?{text}:null
  }
  const lines=[],changes=[]
  let total=0,matches=0
  for(const line of item.lines){
    const source=line.text,pieces=line.runs.map(r=>r.text)
    const edits=[]
    let cursor=0
    while((cursor=source.indexOf(edit.find,cursor))!==-1){
      const end=cursor+edit.find.length
      edits.push({start:cursor,end,value:edit.replace})
      cursor=end
      if(edits.length>256)return null
    }
    if((matches+=edits.length)>256)return null
    for(const {start,end,value} of edits.reverse()){
      let offset=0
      for(const [j,{text}] of line.runs.entries()){
        const next=offset+text.length
        if(start<next&&end>offset){
          const current=pieces[j]
          pieces[j]=current.slice(0,Math.max(0,start-offset))+(start>=offset?value:'')+current.slice(end-offset)
        }
        offset=next
        if(next>=end)break
      }
    }
    const text=pieces.join('')
    if((total+=text.length)>8192||!safeText(text,8192))return null
    lines.push(text)
    for(const [j,{text,run}] of line.runs.entries())if(text!==pieces[j])changes.push({run,value:pieces[j]})
  }
  return changes.length?{changes,text:lines.join('\n')}:null
}

function put(run,value){
  run.ClearContent()
  if(value)run.AddText(value)
}

export function writeText(api,d,plan){
  if(plan.changes){
    for(const {run,value} of plan.changes)put(run,value)
    return
  }
  const lines=plan.text.split('\n'),content=d.GetContent()
  for(let i=content.GetElementsCount()-1;i>=lines.length;i--)content.RemoveElement(i)
  for(const [i,value] of lines.entries()){
    let p=content.GetElement(i)
    if(!p){
      p=api.CreateParagraph()
      if(!content.Push(p))throw Error('Paragraph insertion failed')
      p.SetTextPr(content.GetElement(0).GetTextPr())
    }
    if(!p.GetElementsCount())p.AddText(value)
    else for(let j=0;j<p.GetElementsCount();j++)put(p.GetElement(j),j===0?value:'')
  }
}

export function formatParagraph(p,style){
  if(style.align)p.SetJc(style.align)
  if(style.bold!==undefined)p.SetBold(style.bold)
  if(style.italic!==undefined)p.SetItalic(style.italic)
  if(style.size)p.SetFontSize(style.size*2)
  if(style.color)p.SetColor(...rgb(style.color))
}
export function formatShape(api,d,style){
  if(style.fill)d.SetFill(fill(api,style.fill))
  if(d.Drawing.getDocContent()){
    const content=d.GetContent()
    for(let i=0;i<content.GetElementsCount();i++)formatParagraph(content.GetElement(i),style)
  }
}
export function matchesStyle(item,style){
  if(style.fill&&fillColor(item.raw.spPr?.Fill)!==style.fill.toUpperCase())return false
  for(const line of item.lines||[]){
    if(style.align&&line.para.GetJc()!==style.align)return false
    for(const {run,text} of line.runs){
      if(!text)continue
      if(style.size&&run.GetFontSize()!==style.size*2||style.bold!==undefined&&!!run.GetBold()!==style.bold||
        style.italic!==undefined&&!!run.GetItalic()!==style.italic||style.color&&fontColor(run)!==style.color.toUpperCase())return false
    }
  }
  return true
}
