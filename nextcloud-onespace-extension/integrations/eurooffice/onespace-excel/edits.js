// SPDX-License-Identifier: AGPL-3.0-or-later
import {rectangle,columnName,cellValue,formula,parseEdit} from './operations.js'
import {extent,groups,localRange,safeText,sheetName,visibleSheets} from './inspect.js'
import {sampleRows} from './samples.js'
import {parseVisual} from './visuals.js'

const record=obj=>obj&&typeof obj==='object'&&!Array.isArray(obj)
const only=(obj,keys)=>record(obj)&&Object.keys(obj).every(k=>keys.includes(k))
const between=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max
const rgb=value=>typeof value==='string'&&/^#[a-f0-9]{6}$/i.test(value)
const simple=['selection','write','formula','style','select','clear']
function numberFormat(value){
  if(typeof value!=='string')return null
  const types={number:'#,##0.00',euro:'"€" #,##0.00',percent:'0.00%',date:'yyyy-mm-dd',integer:'#,##0'}
  if(Object.hasOwn(types,value))return types[value]
  return value==='General'||/^[0#,.%$€£¥\-+() ymdhs:/"]{1,62}$/i.test(value)&&value.split('"').length%2===1?value:null
}

function format(sheet,params){
  if(!only(params,['range','bold','italic','underline','wrap','fontSize','fontName','fill','fontColor','horizontal','vertical','numberFormat','border']))return null
  const area=localRange(sheet,params.range)
  if(!area||area.rows*area.cols>1000000)return null
  const result={}
  for(const key of ['bold','italic','underline','wrap']){
    if(params[key]===undefined)continue
    if(typeof params[key]!=='boolean')return null
    result[key]=params[key]
  }
  for(const key of ['fill','fontColor']){
    if(params[key]===undefined)continue
    if(key==='fill'&&params[key]==='none')result.fill=null
    else if(rgb(params[key]))result[key==='fill'?'fill':'text']=parseInt(params[key].slice(1),16)
    else return null
  }
  if(params.fontSize!==undefined){
    if(!between(params.fontSize,6,96))return null
    result.fontSize=params.fontSize
  }
  if(params.fontName!==undefined){
    if(typeof params.fontName!=='string'||!/^[\p{L}0-9][\p{L}0-9 -]{0,40}$/u.test(params.fontName))return null
    result.fontName=params.fontName
  }
  if(params.horizontal!==undefined){
    if(!['left','center','right'].includes(params.horizontal))return null
    result.horizontal=params.horizontal
  }
  if(params.vertical!==undefined){
    if(!['top','center','bottom'].includes(params.vertical))return null
    result.vertical=params.vertical
  }
  if(params.numberFormat!==undefined){
    result.number=numberFormat(params.numberFormat)
    if(!result.number)return null
  }
  if(params.border!==undefined){
    const border=params.border
    if(!only(border,['style','sides','color'])||!['thin','medium','thick','dashed','dotted','double','hair','none'].includes(border.style))return null
    const {color='#64748B',sides='outline'}=border
    const outer=['Left','Right','Top','Bottom']
    if(!rgb(color))return null
    const edges=sides==='all'?[...outer,'InsideHorizontal','InsideVertical']:sides==='outline'?outer:
      Array.isArray(sides)&&sides.length&&sides.length<=4?sides.map(k=>outer.find(s=>s.toLowerCase()===k)):null
    if(!edges||edges.some(e=>!e))return null
    result.border={style:border.style,color:parseInt(color.slice(1),16),edges}
  }
  return Object.keys(result).length?{kind:'style',ref:area.ref,format:result}:null
}
function entry(ref,raw,options){
  const area=rectangle(ref)
  if(!area||area.rows!==1||area.cols!==1)return null
  let value=raw,format
  if(record(raw)){
    if(!only(raw,['value','formula','numberFormat','date'])||['value','formula','date'].filter(k=>Object.hasOwn(raw,k)).length!==1)return null
    if(raw.numberFormat!==undefined&&!(format=numberFormat(raw.numberFormat)))return null
    if(raw.date!==undefined){
      if(typeof raw.date!=='string'||!/^\d{4}-\d\d-\d\d$/.test(raw.date))return null
      const time=Date.parse(raw.date)
      if(!Number.isFinite(time)||new Date(time).toISOString().slice(0,10)!==raw.date)return null
      value='=DATE('+raw.date.split('-').map(Number).join(',')+')'
      format??='yyyy-mm-dd'
    }else if(raw.formula!==undefined){
      if(typeof raw.formula!=='string')return null
      value='='+raw.formula.replace(/^=/,'')
    }else value=raw.value
  }
  const normalized=cellValue(value,area.from,options)
  // Only a parsed formula can contain comparison operators.
  if(normalized===undefined||!safeText(normalized.replace(/[<>]/g,''),500))return null
  return {ref:area.ref,value:normalized,...(format?{format}:{})}
}
function cells(data,options){
  if(!only(data,['cells','replaceFormula'])||!record(data.cells))return null
  const list=Object.entries(data.cells).map(([ref,value])=>entry(ref,value,options))
  if(!list.length||list.length>100||list.some(item=>!item)||new Set(list.map(item=>item.ref)).size!==list.length)return null
  return {kind:'cells',ref:list[0].ref,list,replaceFormula:data.replaceFormula===true}
}

// Bounds for append operations exclude cells that were merely formatted.
// Stop instead of guessing when the target is too far outside the data.
function dataBounds(sheet){
  const size=extent(sheet)
  if(size.rows*size.cols>5000000||size.cols>1024)return null
  let rows=0,cols=0
  const range=sheet.GetRange(size.ref).range
  if(sheet.worksheet.isUserProtectedRangesIntersection(range.bbox,null,true))return null
  range._foreachNoEmpty((cell,r,c)=>{
    if(cell.isNullText()&&!cell.isFormula())return
    rows=Math.max(rows,r+1)
    cols=Math.max(cols,c+1)
  })
  return {rows,cols}
}

function appendRows(sheet,data,options){
  if(!only(data,['rows'])||!Array.isArray(data.rows)||!data.rows.length)return null
  const used=dataBounds(sheet)
  if(!used||used.rows+data.rows.length>1048576)return null
  const first=data.rows[0]
  let rows=data.rows
  if(record(first)){
    if(!used.cols||used.cols>100||sheet.worksheet.getRowHidden(0))return null
    const headers=[]
    for(let i=0;i<used.cols;i++){
      if(sheet.worksheet.getColHidden(i))return null
      const name=sheet.GetRangeByNumber(0,i).GetText()
      if(!safeText(name)||!name||headers.includes(name))return null
      headers.push(name)
    }
    if(!rows.every(row=>only(row,headers)&&Object.keys(row).length))return null
    rows=rows.map(row=>headers.map(name=>Object.hasOwn(row,name)?row[name]:''))
  }
  const cols=rows[0]?.length
  if(!cols||rows.some(row=>!Array.isArray(row)||row.length!==cols))return null
  const range='A'+(used.rows+1)+':'+columnName(cols)+(used.rows+rows.length)
  const edit=parseEdit('write',range+'='+JSON.stringify(rows),null,options)
  return edit&&{...edit,onlyEmpty:true}
}

function fill(sheet,data,options,append){
  if(!only(data,append?['header','formula','values','numberFormat']:['range','formula','numberFormat','replaceFormula']))return null
  let area,header
  if(append){
    const used=dataBounds(sheet)
    if(!used||!used.cols||used.rows<2||used.rows>100001||!safeText(data.header,120)||!data.header.trim()||
      /^[=+\-]/.test(data.header.trim())||!columnName(used.cols+1))return null
    const col=columnName(used.cols+1)
    header={ref:col+'1',value:data.header.trim()}
    area=rectangle(col+'2:'+col+used.rows)
  }else area=localRange(sheet,data.range)
  if(!area||area.cols!==1||area.rows>100000)return null
  const format=data.numberFormat===undefined?undefined:numberFormat(data.numberFormat)
  if(format===null)return null
  const common={kind:'fill',ref:area.ref,header,rows:area.rows,format,replaceFormula:data.replaceFormula===true}
  if(append&&data.values!==undefined){
    if(data.formula!==undefined||!Array.isArray(data.values)||data.values.length!==area.rows)return null
    const values=data.values.map((v,i)=>[cellValue(v,{row:area.from.row+i,col:area.from.col},options)])
    return values.some(([v])=>v===undefined)?null:{...common,values}
  }
  options.fillRows=area.rows
  const value=formula(data.formula,area.from,options)
  if(!value)return null
  // A fixed reference to the output column may be circular further down.
  for(const source of options.sources){
    const from=rectangle(source.ref)
    if(source.sheet===options.sheet&&from.from.col<=area.from.col&&from.to.col>=area.from.col&&
       from.from.row<=area.to.row&&from.to.row>=area.from.row)return null
  }
  return {...common,value}
}

function summarize(api,sheet,data){
  if(!only(data,['sourceSheet','range','groupBy','valueColumn','metric','anchor','headers']))return null
  const source=data.sourceSheet===undefined?sheet:visibleSheets(api).find(s=>s.GetName()===data.sourceSheet)
  const {metric='sum',anchor='A1',headers=['Group',metric]}=data
  if(!source||source.worksheet.getSheetProtection()||!['sum','count','min','max','average'].includes(metric))return null
  const start=rectangle(anchor)
  if(!start||start.rows!==1||start.cols!==1||start.from.col===16384||
    !Array.isArray(headers)||headers.length!==2||!headers.every(v=>safeText(v,100)&&v.trim()&&!/^[=+\-]/.test(v.trim())))return null
  const result=groups(source,data.range,data.groupBy,data.valueColumn)
  if(!result?.length||result.length>5000||start.from.row+result.length>1048576)return null
  const values=[headers]
  for(const row of result){
    const number=metric==='sum'?row.total:metric==='count'?row.n:metric==='average'?row.total/row.n:row[metric]
    if(!Number.isFinite(number)||/^[=+\-]/.test(row.name.trim()))return null
    values.push([row.name,String(number)])
  }
  return {kind:'write',ref:start.ref+':'+columnName(start.from.col+1)+(start.from.row+result.length),value:values,onlyEmpty:true}
}

function structure(kind,sheet,data){
  const size=extent(sheet)
  if(kind==='freeze'){
    const {rows=0,columns=0}=data
    if(!only(data,['rows','columns'])||!Object.keys(data).length||!between(rows,0,500)||!between(columns,0,100))return null
    return {kind,ref:'A1',rows,columns}
  }
  if(kind==='table'){
    const {range,table,style='TableStyleMedium2'}=data
    if(!only(data,['range','table','style'])||!/^TableStyle(?:Light(?:[1-9]|1\d|2[01])|Medium(?:[1-9]|1\d|2[0-8])|Dark(?:[1-9]|1[01]))$/.test(style))return null
    const tables=sheet.worksheet.TableParts||[]
    const existing=table!==undefined?tables.find(t=>t.DisplayName===table):!range&&tables.length===1?tables[0]:null
    if(table!==undefined&&!existing)return null
    const area=localRange(sheet,range??existing?.Ref.getName())
    if(!area||area.rows<2||area.rows*area.cols>1000000||existing&&existing.Ref.getName()!==area.ref)return null
    return {kind,ref:area.ref,style}
  }
  if(['width','autofit'].includes(kind)){
    if(!only(data,kind==='width'?['columns','width']:['columns']))return null
    const columns=data.columns??(kind==='autofit'?'A:'+columnName(size.cols):'')
    if(typeof columns!=='string'||!/^[A-Z]{1,3}(?::[A-Z]{1,3})?$/i.test(columns))return null
    const area=localRange(sheet,columns.includes(':')?columns:columns+':'+columns)
    if(!area||area.cols>128||kind==='width'&&(!Number.isFinite(data.width)||data.width<1||data.width>255))return null
    return {kind,ref:area.ref,width:data.width}
  }
  if(kind==='height'){
    const {rows,height}=data
    if(!only(data,['rows','height'])||!Number.isFinite(height)||height<3||height>409||
      !['string','number'].includes(typeof rows)||!/^[1-9]\d*(?::[1-9]\d*)?$/.test(String(rows)))return null
    const area=localRange(sheet,String(rows).includes(':')?String(rows):rows+':'+rows)
    if(!area||area.rows>100000)return null
    return {kind,ref:area.ref,height}
  }
  if(kind==='insert'||kind==='delete'){
    const {count=1,before,after,from}=data
    const inserting=kind==='insert'
    if(!only(data,inserting?['before','after','count']:['from','count'])||
        !between(count,1,10000)||[before,after,from].filter(n=>n!==undefined).length!==1||
        !between(before??after??from,1,1048576))return null
    const start=before??from??(after+1)
    if(start>size.rows+(inserting?1:0)||(!inserting&&start+count-1>size.rows)||
      inserting&&size.rows+count>1048576||size.rows*size.cols>5000000)return null
    return {kind,ref:'A'+start+':'+columnName(size.cols)+(start+count-1),start,count,
      affected:'A'+start+':'+columnName(size.cols)+Math.max(start+count-1,size.rows)}
  }
  return null
}

export function prepareEdit(api,kind,input,view){
  if(!safeText(input,500)||!input.trim())return null
  const sheet=api.GetActiveSheet()
  if(sheet.GetIndex()!==view.index||sheet.GetName()!==view.sheet)return null
  const names=visibleSheets(api).map(s=>s.GetName())
  const options={sheet:view.sheet,sheets:names,sources:[]}
  if(['switch','add','rename'].includes(kind)){
    if(!sheetName(input))return null
    if(kind==='switch'?!names.includes(input):api.GetSheet(input)!==null)return null
    return {kind,ref:view.ref,name:input}
  }
  if(kind==='chart'||kind==='conditional')return parseVisual(kind,input)
  let edit
  if(simple.includes(kind))edit=parseEdit(kind,input,view.ref,options)
  else{
    let data
    try{data=JSON.parse(input)}catch{return null}
    if(!record(data))return null
    switch(kind){
      case 'sample':{
        if(!only(data,['template','count','language','anchor']))return null
        const used=dataBounds(sheet)
        return used?sampleRows(data,used):null
      }
      case 'cells':edit=cells(data,options);break
      case 'append':edit=appendRows(sheet,data,options);break
      case 'column':case 'fill':edit=fill(sheet,data,options,kind==='column');break
      case 'format':edit=format(sheet,data);break
      case 'summarize':edit=summarize(api,sheet,data);break
      default:edit=structure(kind,sheet,data)
    }
  }
  if(edit&&options.sources.length)edit.sources=options.sources
  return edit
}
