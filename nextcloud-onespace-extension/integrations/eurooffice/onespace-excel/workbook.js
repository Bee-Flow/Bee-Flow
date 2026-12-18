// SPDX-License-Identifier: AGPL-3.0-or-later
import {rectangle,columnName} from './operations.js'
import {safeText,sheetName,extent,visibleSheets} from './inspect.js'
import {verifyVisual} from './visuals.js'

const address=range=>range.GetAddress(false,false,'xlA1',false)

// No automatic workbook transfer. Share the displayed selection, safe tab
// names and active dimensions. Deeper queries need their own control.
export function snapshot(editor,api){
  const sheet=api.GetActiveSheet()
  if(!sheet?.GetVisible())return null
  const name=sheet.GetName()
  if(!sheetName(name))return null
  const selection=sheet.GetSelection()
  const ref=address(selection)
  const active=address(sheet.GetActiveCell())
  const area=rectangle(ref)
  const single=selection.GetAreas().GetCount()===1
  const busy=editor.asc_getCellEditMode()||editor.isLongAction()
  const protectedSheet=!!sheet.worksheet.getSheetProtection()
  const canEdit=!!(single&&area&&!busy&&!protectedSheet&&!editor.isViewMode&&editor.canEdit())
  const state={sheet:name,index:sheet.GetIndex(),ref,active,canEdit,busy:!!busy,values:[],partial:false,
    tools:2,samples:true,tabs:api.GetSheets?visibleSheets(api).slice(0,20).map(s=>s.GetName()):[name],extent:extent(sheet).ref}
  if(!single||!area||busy||protectedSheet){
    state.partial=true
    return state
  }
  const {rows,cols,from}=area
  for(let i=0;i<rows*cols;i++){
    if(i===100||state.values.length===18){state.partial=true;break}
    const row=from.row-1+Math.floor(i/cols),col=from.col-1+i%cols
    const ws=sheet.worksheet
    const cell=sheet.GetRangeByNumber(row,col)
    if(ws.getRowHidden(row)||ws.getColHidden(col)||ws.isUserProtectedRangesIntersection(cell.range.bbox,null,true)){
      state.partial=true
      continue
    }
    const value=String(cell.GetText()??'').trim()
    if(!value)continue
    if(!safeText(value)){state.partial=true;continue}
    state.values.push(address(cell)+' = '+value)
  }
  return state
}

// This packaged command runs inside the editor's undo transaction. The
// active file, sheet, selection, permissions and every target are rechecked
// here, after the user's approval and immediately before the first change.
export function applyInEditor(api,request,applyVisual){
  const {sheet:name,index,ref,active,edit}=request
  const sheet=api.GetActiveSheet()
  const source=sheet.GetSelection()
  const ws=sheet.worksheet
  const editor=ws.workbook.oApi
  if(editor.documentTitle!==request.name||!editor.canEdit()||editor.isViewMode||editor.asc_getCellEditMode()||
    !sheet.GetVisible()||sheet.GetName()!==name||sheet.GetIndex()!==index||
    source.GetAreas().GetCount()!==1||source.GetAddress(false,false,'xlA1',false)!==ref||
    sheet.GetActiveCell().GetAddress(false,false,'xlA1',false)!==active||ws.getSheetProtection()||
    editor.asc_isWorksheetLockedOrDeleted?.(index)||editor.asc_isWorkbookLocked?.())return false
  function checked(tab,target,dimension){
    if(!tab?.GetVisible()||tab.worksheet.getSheetProtection())return null
    const range=tab.GetRange(target)
    if(!range)return null
    const box=range.range.bbox,model=tab.worksheet
    if(model.isUserProtectedRangesIntersection(box,null,true)||!dimension&&model.getMergedByRange(box).all.length)return null
    if(dimension!=='columns')for(let r=box.r1;r<=box.r2;r++)if(model.getRowHidden(r))return null
    if(dimension!=='rows')for(let c=box.c1;c<=box.c2;c++)if(model.getColHidden(c))return null
    return range
  }
  // Preserve leading zeros and the literal plus in phone numbers. Excel's
  // automatic conversion otherwise drops them before the read-back check.
  function literal(value){
    if(Array.isArray(value))return value.map(literal)
    return /^(?:0\d|\+\d[\d ()-]{5,22}\d$|[€£$]\s*\d)/.test(value)?"'"+value:value
  }
  function occupied(range){
    let result=false
    range.range._foreachNoEmpty(cell=>{
      if(!cell.isNullText()||cell.isFormula()){result=true;return true}
    })
    return result
  }
  const color=n=>api.CreateColorFromRGB(n>>16,n>>8&255,n&255)
  for(const item of edit.sources||[]){
    const tab=api.GetSheet(item.sheet)
    if(!tab||tab.GetName()!==item.sheet||!checked(tab,item.ref))return false
  }
  if(edit.kind==='switch'){
    const next=api.GetSheet(edit.name)
    if(!next?.GetVisible()||next.GetName()!==edit.name||next.worksheet.getSheetProtection()||
      editor.asc_isWorksheetLockedOrDeleted(next.GetIndex()))return false
    if(index!==next.GetIndex())editor.asc_showWorksheet(next.GetIndex())
    return true
  }
  if(edit.kind==='add'||edit.kind==='rename'){
    if(editor.asc_isProtectedWorkbook()||!editor.asc_validSheetName(edit.name)||api.GetSheet(edit.name))return false
    if(edit.kind==='add')api.AddSheet(edit.name)
    else sheet.SetName(edit.name)
    return true
  }
  if(edit.kind==='chart'||edit.kind==='conditional')return applyVisual(api,sheet,edit)
  if(edit.kind==='freeze'){
    const pane=sheet.GetFreezePanes()
    if(!edit.rows&&!edit.columns)pane.Unfreeze()
    else if(!edit.columns)pane.FreezeRows(edit.rows)
    else if(!edit.rows)pane.FreezeColumns(edit.columns)
    else pane.FreezeAt(sheet.GetRangeByNumber(edit.rows-1,edit.columns-1))
    return true
  }
  if(edit.kind==='cells'){
    const cells=edit.list.map(item=>checked(sheet,item.ref))
    if(cells.some(cell=>!cell||!edit.replaceFormula&&cell.range.isFormula()))return false
    for(let i=0;i<cells.length;i++){
      const item=edit.list[i]
      if(!cells[i].SetValue(literal(item.value)))return false
      if(item.format)cells[i].SetNumberFormat(item.format)
    }
    return true
  }
  const dimension=['autofit','width'].includes(edit.kind)?'columns':edit.kind==='height'?'rows':null
  const range=checked(sheet,edit.ref,dimension)
  if(!range)return false
  if(edit.kind==='select'){range.Select();return true}
  if(edit.kind==='width'){range.SetColumnWidth(edit.width);return true}
  if(edit.kind==='height'){range.SetRowHeight(edit.height);return true}
  if(edit.kind==='autofit'){range.AutoFit(false,true);return true}
  if(edit.kind==='insert'||edit.kind==='delete'){
    if(!checked(sheet,edit.affected)||editor.asc_isProtectedWorkbook()||ws.getProtectedRanges?.()?.length)return false
    if(edit.kind==='insert')ws.insertRowsBefore(edit.start-1,edit.count)
    else ws.removeRows(edit.start-1,edit.start+edit.count-2)
    return true
  }
  if(edit.kind==='table'){
    const box=range.range.bbox
    const existing=ws.TableParts.find(t=>t.Ref.isEqual(box))
    if(existing)ws.autoFilters.changeTableStyleInfo(edit.style,box)
    else{
      if(ws.TableParts.some(t=>t.Ref.isIntersect(box))||ws.AutoFilter?.Ref?.isIntersect(box))return false
      const headers=new Set()
      for(let c=box.c1;c<=box.c2;c++){
        const cell=sheet.GetRangeByNumber(box.r1,c)
        const text=String(cell.GetText()??'').trim().toLowerCase()
        if(!text||headers.has(text)||cell.range.isFormula())return false
        headers.add(text)
      }
      ws.autoFilters.addAutoFilter(edit.style,box.clone(),true)
    }
    return true
  }
  if(edit.kind==='fill'){
    if(edit.header&&occupied(range)||!edit.replaceFormula&&range.range.isFormulaContains())return false
    const start=range.range.bbox
    const first=sheet.GetRangeByNumber(start.r1,start.c1)
    const promote=!edit.values&&edit.rows>1&&first.range.canPromote(true,true,edit.rows-1)
    if(!edit.values&&edit.rows>1&&!promote)return false
    if(edit.header){
      const header=checked(sheet,edit.header.ref)
      if(!header||occupied(header)||!header.SetValue(edit.header.value))return false
    }
    if(edit.values){
      if(!range.SetValue(literal(edit.values)))return false
    }else{
      if(!first.SetValue(edit.value))return false
      if(promote)first.range.promote(true,true,edit.rows-1,promote)
    }
    if(edit.format)range.SetNumberFormat(edit.format)
    return true
  }
  if(edit.kind==='write'||edit.kind==='clear'){
    if(edit.onlyEmpty&&occupied(range))return false
    if(edit.kind==='write'&&!edit.replaceFormula&&range.range.isFormulaContains?.())return false
    if(!edit.sample)return range.SetValue(edit.kind==='clear'?'':literal(edit.value))
    // The local example generator is the sole source of sample cells.
    // Avoid the editor's auto-linking of generated example addresses.
    const {header,columns,widths}=edit.sample
    const box=range.range.bbox
    const email=columns.indexOf('email')
    const rows=email<0?edit.value:edit.value.map((row,i)=>i?row.map((v,j)=>j===email?'':v):row)
    if(!range.SetValue(rows))return false
    if(email>=0){
      for(let i=1;i<edit.value.length;i++){
        const cell=sheet.GetRangeByNumber(box.r1+i,box.c1+email)
        cell.range.setValue(edit.value[i][email],undefined,false,undefined,true)
      }
    }
    const headings=sheet.GetRange(header)
    headings.SetFillColor(color(0x145945))
    headings.SetFontColor(color(0xFFFFFF))
    headings.SetBold(true)
    for(let i=0;i<columns.length;i++){
      const column=range.GetCols(i+1)
      if(widths[i]&&column.GetColumnWidth()<widths[i])column.SetColumnWidth(widths[i])
      if(columns[i]==='date')column.SetNumberFormat('yyyy-mm-dd')
      if(columns[i]==='value'||columns[i]==='price')column.SetNumberFormat('"€" #,##0.00')
    }
    return true
  }
  if(edit.kind!=='style')return false
  const style=edit.format
  if(style.bold!==undefined)range.SetBold(style.bold)
  if(style.italic!==undefined)range.SetItalic(style.italic)
  if(style.underline!==undefined)range.SetUnderline(style.underline?'single':'none')
  if(style.fontSize)range.SetFontSize(style.fontSize)
  if(style.fontName)range.SetFontName(style.fontName)
  if(style.horizontal)range.SetAlignHorizontal(style.horizontal)
  if(style.vertical)range.SetAlignVertical(style.vertical)
  if(style.wrap!==undefined)range.SetWrap(style.wrap)
  if(style.number)range.SetNumberFormat(style.number)
  if(style.fill!==undefined)range.SetFillColor(style.fill===null?'No Fill':color(style.fill))
  if(style.text!==undefined)range.SetFontColor(color(style.text))
  if(style.border){
    const border=style.border
    for(const edge of border.edges)range.SetBorders(edge,border.style[0].toUpperCase()+border.style.slice(1),color(border.color))
  }
  return true
}

function matchesFormat(cell,style){
  const font=cell.range.getFont()
  const align=cell.range.getAlign()
  return (style.bold===undefined||style.bold===!!font.getBold())&&
    (style.italic===undefined||style.italic===!!font.getItalic())&&
    (style.underline===undefined||style.underline===(font.getUnderline()!==2))&&
    (!style.fontSize||style.fontSize===font.getSize())&&(!style.fontName||style.fontName===font.getName())&&
    (!style.horizontal||align.getAlignHorizontal()===({left:1,center:2,right:0})[style.horizontal])&&
    (!style.vertical||align.getAlignVertical()===({top:4,center:1,bottom:0})[style.vertical])&&
    (style.wrap===undefined||!!cell.GetWrapText()===style.wrap)&&
    (!style.number||cell.GetNumberFormat()===style.number)&&
    (style.fill===undefined||(cell.GetFillColor()?.GetRGB?.()??null)===style.fill)&&
    (style.text===undefined||font.getColor().getRgb()===style.text)
}

function formulaText(text,offset=0){
  // The editor normalizes spacing and may drop quotes from simple sheet
  // names. Never rewrite a number inside a literal, a tab name or a $ row.
  return text.replace(/"(?:[^"]|"")*"|'(?:[^']|'')+'!|[\p{L}_][\p{L}\d_.]*!|(\$?[A-Z]{1,3})(\$?)(\d+)|\s+/giu,
    (token,col,fixed,n)=>col?col+fixed+(Number(n)+(fixed?0:offset)):token.endsWith('!')?
      token.slice(0,-1).replace(/^'|'$/g,'')+'!':token.startsWith('"')?token:'')
}
function matchesValue(cell,value){
  if(value.startsWith('='))return formulaText(cell.GetFormula())===formulaText(value)
  if(cell.range.isFormula())return false
  const actual=String(cell.GetValue2()??'')
  if(actual===value||String(cell.GetText()??'')===value)return true
  // Dates may be displayed in a different locale from the input. Verify the
  // exact Excel day number, never accept a mismatch as a failed write to retry.
  if(/^\d{4}[-/]\d\d[-/]\d\d$/.test(value)){
    const iso=value.replaceAll('/','-')
    const ms=Date.parse(iso)
    if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==iso)return false
    const base=cell.range.worksheet.workbook.workbookPr?.getDate1904?.()?24107:25569
    return Number(actual)===ms/86400000+base
  }
  if(/^(?:0\d|\+\d[\d ()-]{5,22}\d$)/.test(value))return false
  return /^[+-]?\d+(?:[.,]\d+)?$/.test(value)&&actual!==''&&Number(actual)===Number(value.replace(',','.'))
}
function verifyFill(sheet,edit,area){
  if(edit.header&&!matchesValue(sheet.GetRange(edit.header.ref),edit.header.value))return false
  if(edit.format&&sheet.GetRange(edit.ref).GetNumberFormat()!==edit.format)return false
  if(edit.values)return edit.values.every(([v],i)=>matchesValue(sheet.GetRangeByNumber(area.from.row-1+i,area.from.col-1),v))
  let count=0
  sheet.GetRange(edit.ref).range._foreachNoEmpty((cell,r)=>{
    if(!cell.isFormula()||formulaText('='+cell.getFormula())!==formulaText(edit.value,r+1-area.from.row))return true
    count++
  })
  return count===edit.rows
}
function verifyStyles(sheet,area,edit){
  const {from,to,rows,cols}=area
  // The engine applies a single range operation. Verify both boundaries
  // and a point inside it without enumerating one million style objects.
  for(const r of new Set([from.row,from.row+Math.floor(rows/2),to.row])){
    for(const c of new Set([from.col,from.col+Math.floor(cols/2),to.col])){
      if(!matchesFormat(sheet.GetRangeByNumber(r-1,c-1),edit.format))return false
    }
  }
  const border=edit.format.border
  if(!border)return true
  const code={none:0,double:1,hair:2,dotted:5,dashed:6,thin:7,medium:12,thick:13}[border.style]
  const first=sheet.GetRangeByNumber(from.row-1,from.col-1).range.getBorder()
  const last=sheet.GetRangeByNumber(to.row-1,to.col-1).range.getBorder()
  const sides={Left:first.l,Top:first.t,Right:last.r,Bottom:last.b}
  return border.edges.every(edge=>!sides[edge]||sides[edge].s===code&&(!code||sides[edge].c.getRgb()===border.color))
}

// A successful command callback is not, on its own, evidence of an edit.
export function verify(api,request){
  const {edit}=request
  const sheet=api.GetActiveSheet()
  if(['add','switch','rename'].includes(edit.kind)){
    return !!(sheet?.GetVisible()&&sheet.GetName()===edit.name&&
      (edit.kind!=='rename'||sheet.GetIndex()===request.index&&!api.GetSheet(request.sheet)))
  }
  if(sheet.GetIndex()!==request.index||sheet.GetName()!==request.sheet)return false
  if(edit.kind==='select')return address(sheet.GetSelection())===edit.ref
  if(edit.kind==='chart'||edit.kind==='conditional')return verifyVisual(api,sheet,edit)
  if(edit.kind==='cells')return edit.list.every(item=>{
    const cell=sheet.GetRange(item.ref)
    return matchesValue(cell,item.value)&&(!item.format||cell.GetNumberFormat()===item.format)
  })
  const area=rectangle(edit.ref)
  const {from,rows,cols}=area
  if(edit.kind==='fill')return verifyFill(sheet,edit,area)
  if(edit.kind==='style')return verifyStyles(sheet,area,edit)
  if(edit.kind==='table')return sheet.worksheet.TableParts.some(t=>t.Ref.getName()===area.ref&&t.TableStyleInfo.Name===edit.style)
  if(edit.kind==='freeze'){
    const pos=sheet.worksheet.workbook.oApi.wb.getWorksheet().topLeftFrozenCell
    return (pos?.getRow0()??0)===edit.rows&&(pos?.getCol0()??0)===edit.columns
  }
  if(edit.kind==='height')return Math.abs(sheet.GetRange(edit.ref).GetRowHeight()-edit.height)<0.6
  if(edit.kind==='autofit'||edit.kind==='width'){
    for(let i=0;i<cols;i++){
      const w=sheet.GetRange(columnName(from.col+i)+'1').GetColumnWidth()
      if(!w||edit.kind==='width'&&Math.abs(w-edit.width)>.5)return false
    }
    return true
  }
  if(edit.kind==='insert'||edit.kind==='delete'){
    return checkRows(sheet,edit)
  }
  for(let r=0;r<rows;r++){
    for(let c=0;c<cols;c++){
      const cell=sheet.GetRangeByNumber(from.row-1+r,from.col-1+c)
      const value=edit.kind==='clear'?'':Array.isArray(edit.value)?edit.value[r][c]:edit.value
      if(!matchesValue(cell,value))return false
    }
  }
  return true
}

// Check the content next to the inserted or deleted block in the new view.
function checkRows(sheet,edit){
  const area=rectangle(edit.ref)
  const insert=edit.kind==='insert'
  if(insert){
    let blank=true
    sheet.GetRange(area.ref).range._foreachNoEmpty(c=>{if(c.isFormula()||!c.isNullText()){blank=false;return true}})
    if(!blank)return false
  }
  return edit.boundary===rowSignature(sheet,edit.start+(insert?edit.count:0),area.cols)
}
export function rowSignature(sheet,row,cols){
  if(row>1048576)return '[]'
  const result=[]
  const range=sheet.GetRange('A'+row+':'+columnName(cols)+row)
  range.range._foreachNoEmpty((cell,r,c)=>{
    if(!cell.isNullText())result.push([c,cell.isFormula()?true:cell.getValueWithoutFormat()])
  })
  return JSON.stringify(result)
}
