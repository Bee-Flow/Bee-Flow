// SPDX-License-Identifier: AGPL-3.0-or-later
import {columnName,rectangle} from './operations.js'

const confidential=/(?:[<>@]|:\/\/|\b(?:www\.|mailto:|data:|javascript:|blob:|file:|tel:)|(?:^|\s)\/\/|[\p{C}\u2028\u2029]|\b(?:password|wachtwoord|bearer|api[ _-]?key|token|secret|authorization|access[ _-]?key|private[ _-]?key)\b|\b(?:sk[-_]|ghp_|AKIA)[a-zA-Z0-9_-]{12}|[A-Za-z0-9_-]{48})/iu
export function safeText(value,max=160){
  if(typeof value!=='string'||value.length>max||value.length>500)return false
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- Fixed-width token checks on at most 500 code units after normalization.
  const normalized=value.normalize('NFKC')
  return normalized.length<=max&&normalized.length<=500&&!confidential.test(normalized)
}
export const sheetName=name=>safeText(name,31)&&!!name.trim()&&name===name.trim()&&!/[\[\]:*?/\\]|^'|'$/.test(name)
export const visibleSheets=api=>api.GetSheets().filter(s=>s.GetVisible()&&sheetName(s.GetName()))

// GetUsedRange walks every position of the surrounding rectangle on this
// engine. These are constant time outer bounds, including any styled cells.
export function extent(sheet){
  const ws=sheet.worksheet
  const rows=Math.max(1,Math.min(1048576,ws.cellsByColRowsCount||1))
  const cols=Math.max(1,Math.min(16384,ws.getColDataLength?.()||1))
  return {rows,cols,ref:'A1:'+columnName(cols)+rows}
}
export function localRange(sheet,ref){
  if(typeof ref!=='string')return null
  const cols=/^([A-Z]{1,3}):([A-Z]{1,3})$/i.exec(ref)
  if(cols)ref=cols[1]+'1:'+cols[2]+extent(sheet).rows
  const rows=/^([1-9]\d{0,6}):([1-9]\d{0,6})$/.exec(ref)
  if(rows)ref='A'+rows[1]+':'+columnName(extent(sheet).cols)+rows[2]
  return rectangle(ref)
}

const round=n=>Number.isFinite(n)?Number(n.toPrecision(14)):'overflow'
function empty(){
  return {count:0,n:0,total:0,remainder:0,min:Infinity,max:-Infinity}
}
function include(record,value){
  record.count++
  if(!Number.isFinite(value))return
  record.n++
  const y=value-record.remainder
  const result=record.total+y
  record.remainder=(result-record.total)-y
  record.total=result
  record.min=Math.min(value,record.min)
  record.max=Math.max(value,record.max)
}
function describe(key,s){
  return key+' | count='+s.count+' numeric='+s.n+(s.n?' sum='+round(s.total)+' min='+round(s.min)+' max='+round(s.max)+' avg='+round(s.total/s.n):'')
}
function format(cell){
  const style=cell.range.getFont()
  const color=cell.GetFillColor()?.GetRGB?.()
  return [cell.GetNumberFormat(),style.getBold()?'bold':'',style.getItalic()?'italic':'',
    cell.GetWrapText()?'wrap':'',Number.isInteger(color)?'fill #'+color.toString(16).padStart(6,'0'):'',
    cell.range.isFormula()?'formula':''].filter(Boolean).join(', ')
}

function headers(sheet,width){
  const row=[]
  const ws=sheet.worksheet
  if(ws.getRowHidden(0)||ws.getSheetProtection())return ''
  for(let i=0;i<Math.min(10,width);i++){
    if(ws.getColHidden(i))continue
    const cell=sheet.GetRangeByNumber(0,i)
    if(ws.isUserProtectedRangesIntersection(cell.range.bbox,null,true))continue
    const value=String(cell.GetText()??'').trim()
    if(value&&safeText(value,56))row.push(columnName(i+1)+'='+value)
  }
  return row.join(' | ').slice(0,320)
}
function summary(api,sheet,cursor){
  const sheets=visibleSheets(api)
  const start=cursor??0
  if(!Number.isInteger(start)||start<0||start>=sheets.length)return null
  const list=sheets.slice(start,start+18)
  const result=['Visible sheets '+sheets.length]
  for(const entry of list){
    const protectedSheet=entry.worksheet.getSheetProtection()
    result.push((entry.GetIndex()===sheet.GetIndex()?'* ':'')+entry.GetName()+' | '+(protectedSheet?'protected':extent(entry).ref))
  }
  if(start+list.length<sheets.length)result.push('nextCursor='+String(start+list.length))
  const row=headers(sheet,extent(sheet).cols)
  if(row)result.push('Row 1 | '+row)
  const tables=sheet.worksheet.TableParts||[]
  for(const table of tables.slice(0,2)){
    const name=table.DisplayName
    if(name&&safeText(name,90))result.push('Table '+name+' | '+table.Ref.getName())
  }
  return result
}

// Iterate the engine's populated cells only. Excluded rows, filtered rows,
// protected cells, hidden columns and withheld values never enter a result.
function scan(sheet,area,visit){
  const ws=sheet.worksheet
  const range=sheet.GetRange(area.ref).range
  if(ws.isUserProtectedRangesIntersection(range.bbox,null,true))return false
  const hidden=new Set()
  for(let c=area.from.col-1;c<area.to.col;c++)if(ws.getColHidden(c))hidden.add(c)
  range._foreachNoEmpty((cell,r,c)=>{
    if(hidden.has(c)||cell.isNullText())return
    if(visit(cell,r,c)===false)return true
  },null,true)
  return true
}
function numeric(cell){
  return cell.getType()===0?cell.getNumberValue():null
}
function labelOf(sheet,r,c){
  const text=String(sheet.GetRangeByNumber(r,c).GetText()??'').trim()
  return text&&safeText(text)?text:''
}

function totals(sheet,area){
  if(area.cols>20)return null
  const columns=new Map()
  for(let col=area.from.col;col<=area.to.col;col++){
    if(!sheet.worksheet.getColHidden(col-1))columns.set(col-1,empty())
  }
  if(!scan(sheet,area,(cell,r,c)=>{
    if(cell.getType()===1&&!safeText(cell.getValueWithoutFormat()))return
    include(columns.get(c),numeric(cell))
  }))return null
  return Array.from(columns,([col,stats])=>describe(columnName(col+1),stats))
}

// All arithmetic stays in the open editor. A summary can be materialised
// as a small local table without copying thousands of rows through chat.
export function groups(sheet,range,groupBy,valueColumn){
  const group=rectangle(String(groupBy)+'1'),val=rectangle(String(valueColumn)+'1')
  const area=localRange(sheet,range)
  if(!area||!group||!val||area.rows*area.cols>5000000||area.cols>512)return null
  const a=group.from.col-1,b=val.from.col-1
  if(a===b||[a,b].some(c=>c<area.from.col-1||c>=area.to.col||sheet.worksheet.getColHidden(c)))return null
  const rows=new Map()
  let prev=-1,label='',amount=null,overflow=false
  if(!scan(sheet,area,(cell,r,c)=>{
    if(c!==a&&c!==b)return
    if(r!==prev){label='';amount=null;prev=r}
    if(c===a)label=labelOf(sheet,r,c)
    if(c===b)amount=numeric(cell)
    if(!label||!Number.isFinite(amount))return
    if(!rows.has(label)){
      if(rows.size>=10000){overflow=true;return false}
      rows.set(label,empty())
    }
    include(rows.get(label),amount)
  })||overflow)return null
  return Array.from(rows,([name,item])=>({name,...item,total:round(item.total)}))
}

function pageCells(sheet,area,{view,query,cursor=0}){
  if(!Number.isSafeInteger(cursor)||cursor<0||cursor>=area.rows*area.cols)return null
  if(view==='find'&&(typeof query!=='string'||!query.trim()||!safeText(query,100)))return null
  const needle=view==='find'?query.toLocaleLowerCase():''
  const lines=[]
  let size=0
  const start=area.from.row+Math.floor(cursor/area.cols)
  const chunk=rectangle(columnName(area.from.col)+start+':'+columnName(area.to.col)+area.to.row)
  if(!scan(sheet,chunk,(cell,r,c)=>{
    const offset=(r+1-area.from.row)*area.cols+c+1-area.from.col
    if(offset<cursor)return
    const ref=columnName(c+1)+(r+1)
    if(needle&&!String(cell.getValueWithoutFormat()).toLocaleLowerCase().includes(needle))return
    const value=labelOf(sheet,r,c)
    if(!value)return
    const text=ref+' = '+value+(view==='styles'?' | '+format(sheet.GetRangeByNumber(r,c)):'')
    if(!safeText(text,360))return
    if(lines.length>=20||size+text.length>3600){lines.push('nextCursor='+offset);return false}
    size+=text.length
    lines.push(text)
  }))return null
  return lines
}
export function inspectSheet(api,sheet,query){
  if(!query||typeof query!=='object'||Array.isArray(query)||!sheet.GetVisible()||sheet.worksheet.getSheetProtection())return null
  const {view='summary',cursor,groupBy,valueColumn}=query
  if(view==='summary')return summary(api,sheet,cursor)
  const area=localRange(sheet,query.range??extent(sheet).ref)
  if(!area||area.rows*area.cols>5000000||area.cols>512)return null
  let lines
  if(view==='totals')lines=totals(sheet,area)
  else if(view==='group'){
    const rows=groups(sheet,area.ref,groupBy,valueColumn)
    const start=cursor??0
    if(!rows||!Number.isInteger(start)||start<0||start>rows.length)return null
    lines=rows.slice(start,start+12).map(row=>describe(row.name,row))
    if(rows.length>start+12)lines.push('nextCursor='+(start+12))
  }else if(['cells','styles','find'].includes(view))lines=pageCells(sheet,area,query)
  if(!lines)return null
  return [sheet.GetName()+'!'+area.ref+' | '+view+' | visible data only',...lines]
}
