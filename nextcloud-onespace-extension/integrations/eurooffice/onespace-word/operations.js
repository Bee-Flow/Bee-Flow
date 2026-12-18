// SPDX-License-Identifier: AGPL-3.0-or-later
// User input is data only. Check both raw values and decoded JSON strings,
// including strings assembled across Word's formatting runs.
const unsafe=/(?:[<>@]|\/\/|\\\\|\b(?:www\.|https?:|ftps?:|mailto:|data:|javascript:|vbscript:|blob:|file:|tel:)|[\p{C}\u2028\u2029]|\b(?:password|wachtwoord|bearer|api[ _-]?key|token|secret|authorization|access[ _-]?key|private[ _-]?key)\b|\b(?:sk[-_]|ghp_|AKIA)[a-zA-Z0-9_-]{12}|[A-Za-z0-9_-]{48})/iu
export function safeText(value,max=500){
  if(typeof value!=='string'||value.length>max||value.length>65536)return false
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- Fixed-width token checks on at most 65536 code units after normalization.
  const normalized=value.normalize('NFKC')
  return normalized.length<=max&&normalized.length<=65536&&!unsafe.test(normalized)
}
export const knownStyle=s=>typeof s==='string'&&/^(?:Normal|Title|Subtitle|Heading [1-9])$/.test(s)
const text=s=>safeText(s)&&!!s.trim()
const block=ref=>typeof ref==='string'&&/^[PT][1-9]\d{0,6}$/.test(ref)
const paragraph=ref=>block(ref)&&ref[0]==='P'
const table=ref=>block(ref)&&ref[0]==='T'
const index=(n,max=9999999)=>Number.isInteger(n)&&n>=1&&n<=max
const optional=(value,check)=>value===undefined||check(value)
function series(ref,through){
  if(!paragraph(ref))return false
  if(through===undefined)return true
  if(!paragraph(through))return false
  const delta=Number(through.slice(1))-Number(ref.slice(1))
  return delta>=0&&delta<100
}

function matrix(rows){
  if(!Array.isArray(rows)||!index(rows.length,20))return null
  const columns=rows[0]?.length
  if(!index(columns,12)||rows.length*columns>100)return null
  if(rows.some(row=>!Array.isArray(row)||row.length!==columns||
    row.some(value=>!safeText(value)&&!Number.isFinite(value))))return null
  return rows.map(row=>row.map(String))
}

function inspect(data,keys){
  const {mode,start=1,offset,limit=offset===undefined?10:1,query,ref}=data
  if(!index(start)||!index(limit,20))return null
  if(mode==='table'){
    if(!keys('mode','ref','start','limit')||!table(ref))return null
  }else if(mode==='find'){
    if(!keys('mode','query','start','limit')||!text(query))return null
  }else if(mode==='read'){
    if(!keys('mode','start','limit','offset')||!optional(offset,n=>Number.isInteger(n)&&n>=0&&n<32768&&limit===1))return null
  }else if(mode!=='outline'||!keys('mode','start','limit'))return null
  return {kind:'inspect',mode,start,limit,ref,query,offset}
}

export function parseAction(kind,input){
  if(!safeText(input))return null
  let data
  try{data=JSON.parse(input)}catch{return null}
  if(!data||typeof data!=='object'||Array.isArray(data))return null
  const fields=Object.keys(data)
  const keys=(...names)=>fields.every(k=>names.includes(k))
  const {ref,after,find,style,items,type,through}=data
  if(kind==='inspect')return inspect(data,keys)
  if(kind==='select'){
    if(!keys('ref','find')||!block(ref)||find!==undefined&&(!paragraph(ref)||!text(find)))return null
  }else if(kind==='selection'){
    if(!keys('text')||!text(data.text))return null
  }else if(kind==='replace'){
    if(!keys('ref','find','text','all')||!paragraph(ref)||!text(find)||!text(data.text)||
      find===data.text||!optional(data.all,b=>typeof b==='boolean'))return null
  }else if(kind==='write'){
    if(!keys('ref','text')||!paragraph(ref)||!text(data.text))return null
  }else if(kind==='append'||kind==='insert'){
    if(kind==='append'?!keys('text','style'):!keys('after','text','style')||!block(after))return null
    if(!text(data.text)||!optional(style,knownStyle))return null
  }else if(kind==='style'){
    if(!keys('ref','style','through')||!series(ref,through)||!knownStyle(style))return null
  }else if(kind==='format'){
    const props=['bold','italic','underline','fontSize','color','align']
    if(!keys('ref','through','find',...props)||!series(ref,through)||through&&find!==undefined||
      !optional(find,text)||!props.some(k=>fields.includes(k))||
      ['bold','italic','underline'].some(k=>!optional(data[k],b=>typeof b==='boolean'))||
      !optional(data.fontSize,n=>index(n,72)&&n>=6)||!optional(data.color,s=>typeof s==='string'&&/^#[a-f0-9]{6}$/i.test(s))||
      !optional(data.align,v=>['left','center','right','justify'].includes(v)))return null
  }else if(kind==='list'){
    if(!keys('after','type','items')||!optional(after,block)||!['number','bullet'].includes(type)||
      !Array.isArray(items)||!index(items.length,20)||!items.every(text))return null
  }else if(kind==='table'||kind==='cells'){
    if(kind==='table'){
      if(!keys('after','rows')||!optional(after,block))return null
    }else if(!keys('ref','row','column','rows')||!table(ref)||!index(data.row)||!index(data.column))return null
    data.rows=matrix(data.rows)
    if(!data.rows)return null
  }else return null
  return {kind,...data}
}
