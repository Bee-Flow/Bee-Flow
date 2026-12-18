// SPDX-License-Identifier: AGPL-3.0-or-later
import {blockAt,cellAt,paragraph,refAt,styleName,visibleTable} from './document.js'

function snippet(text,max,match=0){
  if(text.length<=max)return text
  let start=Math.min(Math.max(0,match-60),text.length-(max-2))
  if((text.charCodeAt(start)&0xfc00)===0xdc00)start--
  let end=Math.min(text.length,start+max-2)
  if((text.charCodeAt(end-1)&0xfc00)===0xd800)end--
  return (start?'…':'')+text.slice(start,end)+(end<text.length?'…':'')
}
function details(p){
  const para=p.para
  const info=[styleName(para)]
  const numbering=para.GetNumbering()
  if(numbering)info.push('list')
  const align=para.GetJc()
  if(['center','right','both'].includes(align))info.push(align==='both'?'justify':align)
  const props=p.runs.filter(r=>r.end>r.start).map(r=>r.run.Get_CompiledPr(false))
  if(props.length){
    for(const key of ['Bold','Italic','Underline'])if(props.every(pr=>pr[key]))info.push(key.toLowerCase())
    if(props.every(pr=>pr.FontSize===props[0].FontSize)&&Number.isFinite(props[0].FontSize))info.push(props[0].FontSize+'pt')
  }
  return info.filter(Boolean).join(', ')
}

function tableRow(table,ref,row,scan){
  const line=table.GetRow(row)
  const count=line.GetCellsCount()
  const cells=[]
  let budget=330
  for(let col=0;col<Math.min(12,count);col++){
    const p=cellAt(table,row,col,scan)
    const value=p?snippet(p.text,Math.min(160,Math.floor(budget/(Math.min(12,count)-col)))):'[…]'
    budget-=value.length+3
    cells.push(value)
  }
  return ref+' R'+(row+1)+' = '+cells.join(' | ')+(count>12?' | …':'')
}

// A single long paragraph can span several requests. Offsets count Unicode
// code points. Never advance to a different block for a continuation.
function readParagraph(doc,start,offset){
  const ref='P'+start
  const p=paragraph(blockAt(doc,ref))
  if(!p)return null
  const chars=Array.from(p.text)
  if(offset>=chars.length&&offset!==0)return null
  const lines=[]
  let pos=offset,budget=4100
  do{
    const prefix=ref+' ['+(lines.length?'+'+pos:details(p))+'] = '
    const max=Math.min(360,budget)
    if(max<=prefix.length+2)break
    let text=prefix
    while(pos<chars.length&&text.length+chars[pos].length<=max)text+=chars[pos++]
    lines.push(text)
    budget-=text.length
  }while(pos<chars.length)
  if(pos<chars.length)lines.push('next start='+start+' offset='+pos)
  else if(start<doc.GetElementsCount())lines.push('next start='+(start+1))
  return lines
}

// A query never selects, scrolls, invokes Word's document-wide Search or
// serializes a file. Page through physical blocks (rows for table mode).
export function inspectDocument(doc,query){
  const {mode,ref,start,limit,offset}=query
  if(mode==='read'&&(offset!==undefined||limit===1&&refAt(doc,start-1)[0]==='P')){
    return readParagraph(doc,start,offset||0)
  }
  const result=[]
  const table=mode==='table'?blockAt(doc,ref):null
  if(mode==='table'&&!visibleTable(table))return null
  const count=table?table.GetRowsCount():doc.GetElementsCount()
  if(start>count)return null
  const needle=query.query?.toLowerCase()
  const scan={remaining:1500000}
  let budget=4100, index=start-1
  for(;index<count&&index<start-1+10000&&result.length<limit;index++){
    let line
    if(table)line=tableRow(table,ref,index,scan)
    else{
      const address=refAt(doc,index)
      if(!address)continue
      const element=doc.GetElement(index)
      if(address[0]==='T'){
        if(!visibleTable(element)||mode==='find')continue
        line=address+' ['+element.GetRowsCount()+' × '+element.GetRow(0).GetCellsCount()+']'
      }else{
        if(mode==='outline'&&!/^(?:Heading |Title|Subtitle)/.test(styleName(element)))continue
        const p=paragraph(element,scan)
        if(scan.remaining<0)break
        if(!p)continue
        const at=needle?p.text.toLowerCase().indexOf(needle):0
        if(at<0)continue
        const prefix=address+' ['+details(p)+'] = '
        line=prefix+snippet(p.text,360-prefix.length,at)
      }
    }
    if(scan.remaining<0||line.length>budget)break
    result.push(snippet(line,360))
    budget-=line.length
  }
  if(!result.length)result.push('0 results')
  if(index<count)result.push('next start='+(index+1))
  return result
}
