import {useId} from 'react';
import {ResponsiveContainer, BarChart, Bar, LineChart, Line, PieChart, Pie, Cell, XAxis, YAxis, CartesianGrid, Tooltip, Legend} from 'recharts';
export type ChartKind='bar'|'column'|'histogram'|'doughnut'|'pie'|'line';
export type ChartSeries={label:string;values:number[];color:string};
export type DashboardChartProps={title:string;kind:ChartKind;labels:string[];values:number[];colors:string[];selected:number|null;onSelect:(index:number)=>void;extraSeries?:ChartSeries[]};
const format=new Intl.NumberFormat('fr-FR');
export default function DashboardChart({title,kind,labels,values,colors,selected,onSelect,extraSeries=[]}:DashboardChartProps){
 const id=useId();
 const data=labels.map((name,index)=>({name,value:values[index]??0,...Object.fromEntries(extraSeries.map((s,i)=>[`series${i}`,s.values[index]??0]))}));
 const color=(i:number)=>colors[i%Math.max(1,colors.length)]??'#046242';
 const tick={fontSize:11,fill:'var(--ui-chart-tick, #526774)'};
 const tooltip=<Tooltip formatter={(value)=>format.format(Number(value))} contentStyle={{border:'1px solid var(--ui-border)',borderRadius:'var(--ui-radius)',background:'var(--ui-surface)',color:'var(--ui-navy)',boxShadow:'var(--ui-shadow)',fontSize:12}} labelStyle={{fontWeight:650,color:'var(--ui-navy)'}} cursor={{fill:'var(--ui-subtle)'}}/>;
 const horizontal=kind==='bar',radial=kind==='pie'||kind==='doughnut';
 const cells=data.map((row,i)=><Cell key={row.name} fill={color(i)} fillOpacity={selected===null||selected===i?1:.25} stroke={selected===i?'var(--ui-navy)':'transparent'} strokeWidth={selected===i?2:0}/>);
 return <div className="db-chart-canvas" role="group" aria-labelledby={id} style={horizontal?{height:Math.max(208,Math.min(340,labels.length*27+32))}:undefined}>
  <span id={id} className="db-sr">{title}. Les valeurs et les sélections au clavier sont disponibles dans les détails de la carte.</span>
  <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={80}>
   {radial?<PieChart accessibilityLayer>
    <Pie data={data} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={kind==='doughnut'?'60%':0} outerRadius="82%" paddingAngle={kind==='doughnut'?3:1} stroke="var(--ui-surface)" strokeWidth={2} isAnimationActive={false} onClick={(_entry,index)=>onSelect(index)} style={{cursor:'pointer'}}>{cells}</Pie>
    {tooltip}
   </PieChart>:kind==='line'?<LineChart data={data} accessibilityLayer onClick={(state)=>{const index=Number(state.activeTooltipIndex);if(state.activeTooltipIndex!=null&&Number.isInteger(index)&&index>=0&&index<labels.length)onSelect(index);}} margin={{top:10,right:10,bottom:2,left:0}}>
    <CartesianGrid stroke="var(--ui-chart-grid)" strokeDasharray="3 4" vertical={false}/>
    <XAxis dataKey="name" tick={tick} axisLine={false} tickLine={false} minTickGap={18}/>
    <YAxis allowDecimals={false} tick={tick} width={42} axisLine={false} tickLine={false}/>
    {tooltip}<Legend iconType="circle" iconSize={7} wrapperStyle={{fontSize:12,paddingTop:6}}/>
    <Line type="monotone" dataKey="value" name="Présences enregistrées" stroke={color(0)} strokeWidth={2.5} dot={{r:3,cursor:'pointer'}} activeDot={{r:5}} isAnimationActive={false}/>
    {extraSeries.map((s,i)=><Line key={s.label} type="monotone" dataKey={`series${i}`} name={s.label} stroke={s.color} strokeWidth={2} dot={{r:2}} isAnimationActive={false}/>)}
   </LineChart>:<BarChart data={data} layout={horizontal?'vertical':'horizontal'} accessibilityLayer margin={{top:6,right:10,bottom:2,left:0}} barCategoryGap={kind==='histogram'?0:'28%'} barGap={0}>
    <CartesianGrid stroke="var(--ui-chart-grid)" strokeDasharray="3 4" horizontal={!horizontal} vertical={horizontal}/>
    <XAxis type={horizontal?'number':'category'} dataKey={horizontal?undefined:'name'} allowDecimals={false} axisLine={false} tickLine={false} tick={tick} minTickGap={12}/>
    <YAxis type={horizontal?'category':'number'} dataKey={horizontal?'name':undefined} width={horizontal?112:42} allowDecimals={false} axisLine={false} tickLine={false} tick={tick} tickFormatter={horizontal?(value)=>String(value).length>17?`${String(value).slice(0,16)}…`:String(value):undefined}/>
    {tooltip}<Bar dataKey="value" name="Nombre" maxBarSize={kind==='histogram'?60:24} radius={kind==='histogram'?0:horizontal?[0,4,4,0]:[4,4,0,0]} isAnimationActive={false} onClick={(_entry,index)=>onSelect(index)} style={{cursor:'pointer'}}>{cells}</Bar>
   </BarChart>}
  </ResponsiveContainer>
 </div>;
}
