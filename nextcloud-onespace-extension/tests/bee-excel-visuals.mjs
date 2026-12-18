// SPDX-License-Identifier: AGPL-3.0-or-later
// node --test tests/bee-excel-visuals.mjs
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseVisual,applyVisual,verifyVisual} from '../integrations/eurooffice/onespace-excel/visuals.js'

const chart=options=>parseVisual('chart',JSON.stringify({type:'column',dataRange:'A1:C5',...options}))
const conditional=options=>parseVisual('conditional',JSON.stringify({kind:'dataBar',range:'B2:B5',...options}))

test('Native charts use the header, categories and values from the chosen visible tab',()=>{
  const col=chart({dataRange:"'O''Neil Q1'!A1:C10001",title:'Sales',labels:true})
  assert.equal(col.sourceSheet,"O'Neil Q1")
  assert.equal(col.ref,'E1')
  assert.equal(col.axis,'A2:A10001')
  assert.deepEqual(col.series,[{label:'B1',values:'B2:B10001'},{label:'C1',values:'C2:C10001'}])
  const row=chart({type:'line',seriesIn:'rows',dataRange:'Z3:AC5',anchor:'D11'})
  assert.equal(row.ref,'D11')
  assert.equal(row.axis,'AA3:AC3')
  assert.deepEqual(row.series,[{label:'Z4',values:'AA4:AC4'},{label:'Z5',values:'AA5:AC5'}])
  assert.equal(chart({type:'pie',dataRange:'A1:B2'}).series[0].values,'B2')
  for(const [type,native] of Object.entries({column:'bar',bar:'horizontalBar',line:'lineNormal',area:'area',pie:'pie',scatter:'scatter'})){
    assert.equal(chart({type,dataRange:'A1:B3'}).type,native)
  }
})

test('Chart requests reject external, ambiguous, malformed and unbounded sources',()=>{
  for(const options of [
    {type:'constructor'},{type:{toString:0}},{type:'unknown'},{type:'pie'},
    {anchor:'A2:B3'},{anchor:'XFE2'},{dataRange:'A1:B1'},{dataRange:'A2:A4'},
    {dataRange:'A1:C1048576'},{dataRange:'[Other.xlsx]Q1!B1:C3'},{dataRange:'A!B!A1:C5'},
    {dataRange:'Other!A1:C5',sourceSheet:'Data'},{sourceSheet:'Part/Tab'},{sourceSheet:'A\nB'},
    {sourceSheet:[]},{dataRange:'R1C1:R2C1'},{title:'<mark>'},{title:'http://example.invalid'},{title:'x'.repeat(121)},
    {labels:1},{legend:'javascript:fail'},{seriesIn:'row'},{source:'x'},
  ])assert.equal(chart(options),null,JSON.stringify(options))
  for(const text of ['{}','null','false','[1]','not json','\n',' '.repeat(501)])assert.equal(parseVisual('chart',text),null)
  assert.equal(parseVisual('unexpected','{}'),null)
})

test('Conditional formatting uses only supported dynamic styles with exact numeric comparisons',()=>{
  assert.equal(conditional({color:'#009988'}).color,0x009988)
  assert.equal(conditional({range:'D2:D100001'}).ref,'D2:D100001')
  assert.deepEqual(conditional({kind:'colorScale',colors:['#000000','#ff0000','#FFFFFF']}).colors,[0,0xff0000,0xffffff])
  const within=conditional({kind:'cellIs',operator:'between',value:-1.5,value2:0,fill:'#E3FFDA',bold:true})
  assert.equal(within.operator,'xlBetween')
  assert.equal(within.value2,0)
  assert.equal(within.fill,0xe3ffda)
  for(const options of [
    {kind:'cellIs',operator:'equal',value:'=A1'},{kind:'cellIs',operator:'unknown',value:1},
    {kind:'cellIs',operator:'between',value:3},{kind:'cellIs',operator:'between',value:3,value2:-1},
    {kind:'cellIs',operator:'lessThan',value:0,value2:4},{kind:'dataBar',color:'red'},
    {kind:'colorScale',colors:['#123456']},{kind:'colorScale',colors:['#111111',0]},
    {range:'A1:T1048576'},{range:'Sheet2!A2:C8'},{rule:'extra'},{kind:'expression'},
  ])assert.equal(conditional(options),null,JSON.stringify(options))
})

function tab(name){
  const worksheet={
    getRowHidden:()=>false,getColHidden:()=>false,getSheetProtection:()=>false,
    isUserProtectedRangesIntersection:()=>false,getMergedByRange:()=>({all:[]}),
  }
  return {
    GetVisible:()=>true,GetName:()=>name,GetAllCharts:()=>[],worksheet,
    GetRange:ref=>({
      GetAddress:()=>ref,GetValue2:()=>[['Date','Sales'],['Mon','12'],['Tue','14']],
      range:{bbox:ref==='D1'?{c1:3,c2:3,r1:0,r2:0}:{c1:0,c2:1,r1:0,r2:2}},
    }),
    AddChart:()=>assert.fail('The editor must reject this request before adding a chart'),
  }
}

test('Both the anchor and data source are checked, including hidden and protected cells',()=>{
  const summary=tab('Summary'),data=tab('Data'),api={GetSheet:()=>data}
  const edit=chart({dataRange:'Data!A1:B3'})
  for(const target of [summary,data]){
    for(const [obj,key,value] of [
      [target,'GetVisible',false],[target.worksheet,'getSheetProtection',true],
      [target.worksheet,'getRowHidden',true],[target.worksheet,'getColHidden',true],
      [target.worksheet,'isUserProtectedRangesIntersection',true],[target.worksheet,'getMergedByRange',{all:[{}]}],
    ]){
      const initial=obj[key]
      obj[key]=()=>value
      assert.equal(applyVisual(api,summary,edit),false)
      obj[key]=initial
    }
  }
  assert.equal(applyVisual({GetSheet:()=>null},summary,edit),false)
  assert.equal(applyVisual({GetSheet:()=>tab('Other')},summary,edit),false)
  summary.GetAllCharts=()=>[{Chart:{drawingBase:{from:{col:3,row:0}}}}]
  assert.equal(applyVisual(api,summary,edit),false)
})

test('A chart is complete only when all linked data still points to the exact sheet and cells',()=>{
  const sheet=tab('Summary')
  const edit=chart({dataRange:'Data!A1:B3',labels:true,title:'Sales'})
  const values={f:'Data!$B$2:$B$3'}
  const series={tx:{strRef:{f:'Data!$B$1'}},cat:{strRef:{f:'Data!$A$2:$A$3'}},val:{numRef:values}}
  const model={
    drawingBase:{from:{col:3,row:0}},chart:{plotArea:{charts:[{dLbls:{showVal:true}}]}},
    getAllSeries:()=>[series],
  }
  sheet.GetAllCharts=()=>[{GetChartType:()=>'bar',GetTitle:()=>'Sales\r\n',Chart:model}]
  assert.equal(verifyVisual({},sheet,edit),true)
  values.f='Other!$B$2:$B$3'
  assert.equal(verifyVisual({},sheet,edit),false)
  values.f='Data!$B$2:$B$4'
  assert.equal(verifyVisual({},sheet,edit),false)
  values.f='Data!$B$2:$B$3'
  model.chart.plotArea.charts[0].dLbls.showVal=false
  assert.equal(verifyVisual({},sheet,edit),false)
})

test('Conditional formatting is verified against the actual rule, range and chosen colors',()=>{
  const edit=conditional({kind:'colorScale',colors:['#88EEFF','#0066CC']})
  const colors=[0x88EEFF,0x0066CC]
  const actual={
    GetType:()=>'xlColorScale',GetAppliesTo:()=>({GetAddress:()=>'B2:B5'}),
    GetColorScaleCriteria:()=>colors.map(v=>({GetColor:()=>({GetRGB:()=>v})})),
  }
  const sheet={GetRange:()=>({GetFormatConditions:()=>({GetCount:()=>1,GetItem:()=>actual})})}
  assert.equal(verifyVisual({},sheet,edit),true)
  colors[1]=0
  assert.equal(verifyVisual({},sheet,edit),false)
  colors[1]=0x0066CC
  actual.GetAppliesTo=()=>({GetAddress:()=>'C2:C5'})
  assert.equal(verifyVisual({},sheet,edit),false)
})
