// SPDX-License-Identifier: AGPL-3.0-or-later
import {columnName,rectangle} from './operations.js'
import {safeText,sheetName} from './inspect.js'

const charts={column:'bar',bar:'horizontalBar',line:'lineNormal',pie:'pie',area:'area',scatter:'scatter'}
const operators={
  lessThan:'xlLess',greaterThan:'xlGreater',lessThanOrEqual:'xlLessEqual',greaterThanOrEqual:'xlGreaterEqual',
  equal:'xlEqual',notEqual:'xlNotEqual',between:'xlBetween',notBetween:'xlNotBetween',
}
const fields=(obj,allowed)=>Object.keys(obj).every(k=>allowed.includes(k))
const rgb=s=>typeof s==='string'&&/^#[a-f0-9]{6}$/i.test(s)
const numberOf=s=>Number.parseInt(s.slice(1),16)
const plain=s=>safeText(s,120)&&!!s&&s.trim()===s
const address=(col,row)=>columnName(col)+row

// Build the exact category/series references once. Numeric labels such as years
// must stay on the category axis even when Office guesses another data series.
function seriesFor(area,rows){
  const at=(series,point)=>address(area.from.col+(rows?point:series),area.from.row+(rows?series:point))
  const points=(rows?area.cols:area.rows)-1
  const line=i=>at(i,1)+(points>1?':'+at(i,points):'')
  const count=(rows?area.rows:area.cols)-1
  return {axis:line(0),series:Array.from({length:count},(_,i)=>({label:at(i+1,0),values:line(i+1)}))}
}

function chart(data){
  const {type,title,labels,seriesIn='columns',legend}=data
  if(!fields(data,['type','dataRange','title','anchor','sourceSheet','seriesIn','labels','legend'])||
    typeof type!=='string'||!Object.hasOwn(charts,type)||!['columns','rows'].includes(seriesIn)||
    (title!==undefined&&!plain(title))||
    (labels!==undefined&&typeof labels!=='boolean')||
    (legend!==undefined&&!['none','bottom','right','left','top'].includes(legend)))return null
  let {dataRange,sourceSheet}=data
  if(!plain(dataRange))return null
  const split=dataRange.lastIndexOf('!')
  if(split!==-1){
    let name=dataRange.slice(0,split)
    if(/^'(?:[^']|'')+'$/.test(name))name=name.slice(1,-1).replaceAll("''","'")
    if(sourceSheet!==undefined&&sourceSheet!==name)return null
    sourceSheet=name
    dataRange=dataRange.slice(split+1)
  }
  if(sourceSheet!==undefined&&(!sheetName(sourceSheet)||sourceSheet.includes('!')))return null
  const area=rectangle(dataRange)
  const rows=seriesIn==='rows'
  if(!area||area.rows<2||area.cols<2||area.rows*area.cols>100000||
    (rows?area.rows:area.cols)>(type==='pie'?2:33)||(rows?area.cols:area.rows)>32768)return null
  const anchor=rectangle(data.anchor===undefined?address(area.to.col+2,area.from.row):data.anchor)
  if(!anchor||anchor.rows!==1||anchor.cols!==1)return null
  const {axis,series}=seriesFor(area,rows)
  return {kind:'chart',ref:anchor.ref,sourceSheet,dataRange:area.ref,type:charts[type],rows,
    axis,series,title,labels,legend:legend??(type==='pie'||series.length>1?'bottom':'none')}
}

function conditional(data){
  const area=rectangle(data.range)
  if(!area||area.rows*area.cols>1000000)return null
  const base={kind:'conditional',ref:area.ref}
  if(data.kind==='dataBar'){
    const {color='#2576CC'}=data
    return fields(data,['range','kind','color'])&&rgb(color)?{...base,type:'xlDatabar',color:numberOf(color)}:null
  }
  if(data.kind==='colorScale'){
    const {colors=['#F8696B','#FFEB84','#63BE7B']}=data
    if(!fields(data,['range','kind','colors'])||!Array.isArray(colors)||![2,3].includes(colors.length)||!colors.every(rgb))return null
    return {...base,type:'xlColorScale',colors:colors.map(numberOf)}
  }
  const {operator,value,value2,fill,fontColor,bold}=data
  if(data.kind!=='cellIs'||!fields(data,['range','kind','operator','value','value2','fill','fontColor','bold'])||
    typeof operator!=='string'||!Object.hasOwn(operators,operator)||!Number.isFinite(value)||
    (['between','notBetween'].includes(operator)?!Number.isFinite(value2)||value2<value:value2!==undefined)||
    (fill!==undefined&&!rgb(fill))||(fontColor!==undefined&&!rgb(fontColor))||(bold!==undefined&&typeof bold!=='boolean'))return null
  const color=fill??(fontColor||bold?undefined:'#FFCFD2')
  return {...base,type:'xlCellValue',operator:operators[operator],value,value2,
    fill:color&&numberOf(color),fontColor:fontColor&&numberOf(fontColor),bold}
}

export function parseVisual(kind,input){
  if(typeof input!=='string'||input.length>500||/[\p{C}\u2028\u2029<>@]/u.test(input))return null
  let data
  try{data=JSON.parse(input)}catch{return null}
  if(!data||typeof data!=='object'||Array.isArray(data))return null
  return kind==='chart'?chart(data):kind==='conditional'?conditional(data):null
}

// Serialized with the packaged spreadsheet command. Only the closed set of
// operations parsed above can run, and the editor checks both sheets again.
export function applyVisual(api,sheet,edit){
  function visible(tab,ref){
    if(!tab?.GetVisible()||tab.worksheet.getSheetProtection())return null
    const range=tab.GetRange(ref)
    if(!range||range.GetAddress(false,false,'xlA1',false)!==ref)return null
    const box=range.range.bbox,ws=tab.worksheet
    if(ws.isUserProtectedRangesIntersection(box,null,true)||ws.getMergedByRange(box).all.length)return null
    for(let i=box.r1;i<=box.r2;i++)if(ws.getRowHidden(i))return null
    for(let i=box.c1;i<=box.c2;i++)if(ws.getColHidden(i))return null
    return range
  }
  const target=visible(sheet,edit.ref)
  if(!target)return false
  if(edit.kind==='conditional'){
    const rules=target.GetFormatConditions()
    const color=n=>api.CreateColorFromRGB(n>>16,n>>8&255,n&255)
    if(edit.type==='xlDatabar'){
      const bar=rules.AddDatabar()
      if(!bar)return false
      bar.SetBarColor(color(edit.color))
    }else if(edit.type==='xlColorScale'){
      const criteria=rules.AddColorScale(edit.colors.length)?.GetColorScaleCriteria()
      if(criteria?.length!==edit.colors.length)return false
      criteria.forEach((item,i)=>item.SetColor(color(edit.colors[i])))
    }else if(edit.type==='xlCellValue'){
      const rule=rules.Add(edit.type,edit.operator,edit.value,edit.value2)
      if(!rule)return false
      if(edit.fill!==undefined)rule.SetFillColor(color(edit.fill))
      if(edit.fontColor!==undefined)rule.GetFont().SetColor(color(edit.fontColor))
      if(edit.bold!==undefined)rule.GetFont().SetBold(edit.bold)
    }else return false
    return true
  }
  if(edit.kind!=='chart')return false
  const source=edit.sourceSheet===undefined?sheet:api.GetSheet(edit.sourceSheet)
  if(!source||edit.sourceSheet!==undefined&&source.GetName()!==edit.sourceSheet)return false
  if(/[\[\]!:]/.test(source.GetName()))return false
  const data=visible(source,edit.dataRange)
  if(!data)return false
  const {r1,c1}=target.range.bbox
  if(sheet.GetAllCharts().some(item=>{
    const from=item.Chart.drawingBase?.from
    return from?.row===r1&&from.col===c1
  }))return false
  const values=data.GetValue2()
  const numeric=v=>v!==null&&String(v).trim()!==''&&Number.isFinite(Number(v))
  // Check that every requested series has data. Never recite the underlying
  // rows in chat or substitute a new table for missing source values.
  const valid=edit.series.every((_,i)=>edit.rows?values[i+1].some((v,j)=>j>0&&numeric(v)):
    values.some((row,j)=>j>0&&numeric(row[i+1])))
  if(!valid)return false
  if(edit.type==='scatter'&&!(edit.rows?values[0].some((v,j)=>j>0&&numeric(v)):values.some((row,j)=>j>0&&numeric(row[0]))))return false
  const prefix="'"+source.GetName().replaceAll("'","''")+"'!"
  const chart=sheet.AddChart(prefix+edit.dataRange,edit.rows,edit.type,2,4650000,2700000,c1,0,r1,0)
  if(!chart)return false
  const model=chart.Chart
  let series=model.getAllSeries()
  if(series.length===edit.series.length+1){
    chart.RemoveSeria(series[0].idx)
    series=model.getAllSeries()
  }
  if(series.length!==edit.series.length)return false
  const local=formula=>formula?.slice(formula.lastIndexOf('!')+1).replaceAll('$','')
  let categories=false
  for(let i=0;i<series.length;i++){
    const s=series[i],line=edit.series[i]
    if(local(s.tx?.strRef?.f)!==line.label&&!chart.SetSeriaName(prefix+line.label,s.idx))return false
    if(local((s.val||s.yVal)?.numRef?.f)!==line.values&&!model.SetSeriaValues(prefix+line.values,s.idx))return false
    const axis=s.cat||s.xVal
    if(local(axis?.strRef?.f||axis?.numRef?.f)!==edit.axis){
      if(edit.type!=='scatter')categories=true
      else if(!chart.SetSeriaXValues(prefix+edit.axis,s.idx))return false
    }
  }
  if(categories&&!chart.SetCatFormula(prefix+edit.axis))return false
  if(edit.title)chart.SetTitle(edit.title,14,true)
  chart.SetLegendPos(edit.legend)
  if(edit.labels!==undefined){
    chart.SetShowDataLabels(false,false,edit.labels,false)
    // Office styles can override the chart setting per series or pie slice.
    for(const s of series){
      s.dLbls?.setShowVal(edit.labels)
      for(const point of s.dLbls?.dLbl||[])point.setShowVal(edit.labels)
    }
  }
  return true
}

function checkRule(range,edit){
  const rules=range.GetFormatConditions()
  for(let i=rules.GetCount();i>0;i--){
    const rule=rules.GetItem(i)
    if(!rule||rule.GetType()!==edit.type||rule.GetAppliesTo()?.GetAddress(false,false,'xlA1',false)!==edit.ref)continue
    if(edit.type==='xlDatabar')return rule.GetBarColor()?.GetRGB()===edit.color
    if(edit.type==='xlColorScale'){
      const criteria=rule.GetColorScaleCriteria()
      return criteria?.length===edit.colors.length&&criteria.every((c,j)=>c.GetColor()?.GetRGB()===edit.colors[j])
    }
    if(edit.type==='xlCellValue'&&rule.GetOperator()===edit.operator&&Number(rule.GetFormula1())===edit.value&&
      (edit.value2===undefined||Number(rule.GetFormula2())===edit.value2)){
      return (edit.fill===undefined||rule.GetFillColor()?.GetRGB?.()===edit.fill)&&
        (edit.fontColor===undefined||rule.GetFont()?.GetColor()?.GetRGB()===edit.fontColor)&&
        (edit.bold===undefined||!!rule.GetFont()?.GetBold()===edit.bold)
    }
  }
  return false
}

export function verifyVisual(api,sheet,edit){
  if(edit.kind==='conditional')return checkRule(sheet.GetRange(edit.ref),edit)
  if(edit.kind!=='chart')return false
  const {r1,c1}=sheet.GetRange(edit.ref).range.bbox
  const source=edit.sourceSheet??sheet.GetName()
  function linked(formula,ref){
    if(!formula)return false
    const split=formula.lastIndexOf('!')
    if(split<1)return false
    const name=formula.slice(0,split).replace(/^'(.*)'$/,'$1').replaceAll("''","'")
    return name===source&&formula.slice(split+1).replaceAll('$','')===ref
  }
  return sheet.GetAllCharts().some(chart=>{
    const model=chart.Chart
    const from=model.drawingBase?.from
    if(from?.row!==r1||from.col!==c1||chart.GetChartType()!==edit.type||
      (edit.title&&chart.GetTitle()?.trim()!==edit.title))return false
    const legend=model.chart.legend?.legendPos??0
    if(['none','left','top','right','bottom'][legend]!==edit.legend)return false
    if(edit.labels!==undefined&&!!model.chart.plotArea.charts[0].dLbls?.showVal!==edit.labels)return false
    const series=model.getAllSeries()
    return series.length===edit.series.length&&series.every((s,i)=>{
      if(edit.labels!==undefined&&s.dLbls&&(s.dLbls.showVal!==edit.labels||
        s.dLbls.dLbl?.some(point=>point.showVal!==edit.labels)))return false
      const axis=s.cat||s.xVal
      return linked(s.tx?.strRef?.f,edit.series[i].label)&&linked((s.val||s.yVal)?.numRef?.f,edit.series[i].values)&&
        linked(axis?.strRef?.f||axis?.numRef?.f,edit.axis)
    })
  })
}
