import { useId } from "react";
import {
  ResponsiveContainer, BarChart, Bar, AreaChart, Area, PieChart, Pie, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend,
} from "recharts";

export type ChartKind = "bar" | "column" | "histogram" | "doughnut" | "area" | "gauge";
export type ChartSeries = { label: string; values: number[]; color: string };
type Props = {
  title: string; kind: ChartKind; labels: string[]; values: number[];
  colors: string[]; onSelect: (index: number) => void; valueLabel?: string;
  totalLabel?: string; series?: ChartSeries[]; unit?: string;
};
const format = new Intl.NumberFormat("fr-FR", {maximumFractionDigits:1});
const axisFormat = new Intl.NumberFormat("fr-FR", {notation:"compact",maximumFractionDigits:1});
export default function DashboardChart({title,kind,labels,values,colors,onSelect,valueLabel="Nombre",totalLabel,series=[],unit=""}: Props) {
  const id=useId().replace(/:/g,"");
  const data=labels.map((name,index)=>({name,value:values[index]??0,...Object.fromEntries(series.map((s,i)=>["s"+i,s.values[index]??0]))}));
  const color=(index:number)=>colors[index%Math.max(colors.length,1)]??"#046242";
  const tick={fontSize:10,fill:"var(--db-muted)"};
  const radial=kind==="doughnut"||kind==="gauge", horizontal=kind==="bar";
  const cells=data.map((d,i)=><Cell key={d.name} fill={color(i)} stroke={radial?"var(--db-surface)":"transparent"} strokeWidth={radial?2:0}/>);
  const tooltip=<Tooltip formatter={(v)=>format.format(Number(v))+(unit?" "+unit:"")} contentStyle={{border:"1px solid var(--db-line)",borderRadius:"6px 0 6px 0",background:"var(--db-surface)",color:"var(--db-ink)",boxShadow:"0 8px 28px #0b253619",fontSize:12}} labelStyle={{fontWeight:650,color:"var(--db-ink)"}} cursor={{fill:"var(--db-subtle)"}}/>;
  return <div className={`db-plot db-plot-${kind}`} role="group" aria-label={title+" — les valeurs sont aussi accessibles par les liens de la carte"}>
    <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={100}>
      {radial ? <PieChart accessibilityLayer>
        <Pie data={data} dataKey="value" nameKey="name" cx="50%" cy={kind==="gauge"?"76%":"50%"} innerRadius="69%" outerRadius="94%" startAngle={kind==="gauge"?180:90} endAngle={kind==="gauge"?0:-270} paddingAngle={kind==="gauge"?0:2} isAnimationActive={false} onClick={(_d,i)=>onSelect(i)} style={{cursor:"pointer"}}>{cells}</Pie>
        {tooltip}
      </PieChart>:kind==="area"?<AreaChart data={data} accessibilityLayer margin={{top:10,right:12,bottom:3,left:0}} onClick={state=>{const i=Number(state.activeTooltipIndex);if(state.activeTooltipIndex!=null&&Number.isInteger(i)&&i>=0&&i<labels.length)onSelect(i);}}>
        <defs>{[color(0),...series.map(s=>s.color)].map((c,i)=><linearGradient key={i} id={id+"g"+i} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={c} stopOpacity={0.25}/><stop offset="100%" stopColor={c} stopOpacity={0.025}/></linearGradient>)}</defs>
        <CartesianGrid stroke="var(--db-line)" strokeDasharray="3 5" vertical={false}/>
        <XAxis dataKey="name" tick={tick} tickLine={false} axisLine={false} minTickGap={16}/>
        <YAxis allowDecimals={false} tickFormatter={v=>axisFormat.format(Number(v))} width={35} tick={tick} axisLine={false} tickLine={false}/>
        {tooltip}
        <Area type="monotone" dataKey="value" name={valueLabel} stroke={color(0)} fill={`url(#${id}g0)`} strokeWidth={2} dot={data.length===1?{r:4}:false} activeDot={{r:5,cursor:"pointer"}} isAnimationActive={false}/>
        {series.map((s,i)=><Area key={s.label} type="monotone" dataKey={"s"+i} name={s.label} stroke={s.color} fill={`url(#${id}g${i+1})`} strokeWidth={2} dot={data.length===1?{r:4}:false} activeDot={{r:5,cursor:"pointer"}} isAnimationActive={false}/>)}
        <Legend iconType="circle" iconSize={7} wrapperStyle={{fontSize:11,paddingTop:4}}/>
      </AreaChart>:<BarChart data={data} layout={horizontal?"vertical":"horizontal"} accessibilityLayer margin={{top:6,right:8,bottom:4,left:0}} barCategoryGap={kind==="histogram"?0:"26%"} barGap={0}>
        <CartesianGrid stroke="var(--db-line)" strokeDasharray="3 5" horizontal={!horizontal} vertical={horizontal}/>
        <XAxis type={horizontal?"number":"category"} dataKey={horizontal?undefined:"name"} allowDecimals={false} tick={tick} axisLine={false} tickLine={false} minTickGap={8} tickFormatter={horizontal?v=>axisFormat.format(Number(v)):undefined}/>
        <YAxis type={horizontal?"category":"number"} dataKey={horizontal?"name":undefined} width={horizontal?96:34} allowDecimals={false} tick={tick} axisLine={false} tickLine={false} tickFormatter={horizontal?v=>String(v).length>15?String(v).slice(0,14)+"…":String(v):v=>axisFormat.format(Number(v))}/>
        {tooltip}
        <Bar dataKey="value" name={valueLabel} maxBarSize={kind==="histogram"?56:30} radius={kind==="histogram"?0:horizontal?[0,3,3,0]:[3,3,0,0]} isAnimationActive={false} onClick={(_d,i)=>onSelect(i)} style={{cursor:"pointer"}}>{cells}</Bar>
      </BarChart>}
    </ResponsiveContainer>
    {radial&&totalLabel!==undefined&&<div className="db-radial-center" aria-hidden="true"><strong>{totalLabel}</strong><span>{kind==="gauge"?"Progression":"Total"}</span></div>}
  </div>;
}
