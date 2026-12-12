import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { VisualSpec, ChartSpec, PlotSpec, GeometrySpec, DiagramSpec, CircuitSpec, CircuitElement } from './chat-content';
import { saveBlob } from './platform/files';
import { samplePlot } from './chat-math';
import { ui, useInterfaceLanguage } from './i18n';

const colors=['#2c6854','#b07b36','#5e719e','#9b6382'];
const number=(n:number)=>Math.abs(n)>=10000||Math.abs(n)>0&&Math.abs(n)<.01?n.toExponential(1):Number(n.toFixed(2)).toString();
function ticks(min:number,max:number,count=5){const rough=(max-min)/count,base=10**Math.floor(Math.log10(rough)),factor=[1,2,2.5,5,10].reduce((a,b)=>Math.abs(a-rough/base)<Math.abs(b-rough/base)?a:b),step=base*factor,start=Math.ceil(min/step);return Array.from({length:Math.min(20,Math.floor(max/step)-start+1)},(_,i)=>Number(((start+i)*step).toPrecision(12)))}
function axes(xMin:number,xMax:number,yMin:number,yMax:number,width=680,height=340){
 const left=66,right=24,top=24,bottom=58;
 return {width,height,left,right,top,bottom,x:(n:number)=>left+(n-xMin)/(xMax-xMin)*(width-left-right),y:(n:number)=>height-bottom-(n-yMin)/(yMax-yMin)*(height-top-bottom)};
}
function Grid({a,xMin,xMax,yMin,yMax,xLabel='',yLabel=''}:{a:ReturnType<typeof axes>;xMin:number;xMax:number;yMin:number;yMax:number;xLabel?:string;yLabel?:string}){return <>
 {ticks(yMin,yMax).map(y=><g key={y}><line x1={a.left} x2={a.width-a.right} y1={a.y(y)} y2={a.y(y)} stroke="#dce7df" strokeDasharray="3 5"/><text x={a.left-9} y={a.y(y)+4} textAnchor="end">{number(y)}</text></g>)}
 {ticks(xMin,xMax,7).map(x=><text key={x} x={a.x(x)} y={a.height-a.bottom+24} textAnchor="middle">{number(x)}</text>)}
 <line x1={a.left} x2={a.width-a.right} y1={a.y(Math.max(yMin,Math.min(yMax,0)))} y2={a.y(Math.max(yMin,Math.min(yMax,0)))} stroke="#84998c"/>
 <line x1={a.x(Math.max(xMin,Math.min(xMax,0)))} x2={a.x(Math.max(xMin,Math.min(xMax,0)))} y1={a.top} y2={a.height-a.bottom} stroke="#84998c"/>
 <text x={(a.width+a.left-a.right)/2} y={a.height-7} textAnchor="middle">{xLabel}</text><text transform={`translate(15 ${(a.height-a.bottom+a.top)/2}) rotate(-90)`} textAnchor="middle">{yLabel}</text>
 </>}
function Chart({v}:{v:ChartSpec}){
 const values=v.series.flatMap(s=>s.values.filter((n):n is number=>n!==null)),min=Math.min(0,...values),max=Math.max(0,...values),padding=Math.max(.5,(max-min)*.12),yMin=min<0?min-padding:0,yMax=max+padding;
 const xs=v.type==='scatter'?v.labels.map(Number):v.labels.map((_,i)=>i),xMin=v.type==='scatter'?Math.min(...xs)-.5:-.5,xMax=v.type==='scatter'?Math.max(...xs)+.5:Math.max(.5,v.labels.length-.5),a=axes(xMin,xMax,yMin,yMax);
 const segments=(values:(number|null)[])=>{const groups:string[][]=[];let current:string[]=[];values.forEach((n,i)=>{if(n===null){if(current.length)groups.push(current);current=[]}else current.push(`${a.x(xs[i])},${a.y(n)}`)});if(current.length)groups.push(current);return groups};
 return <><svg viewBox={`0 0 ${a.width} ${a.height}`} role="img" aria-label={v.title}>
 <Grid a={a} xMin={xMin} xMax={xMax} yMin={yMin} yMax={yMax} xLabel={v.xLabel} yLabel={v.yLabel}/>
 {v.type!=='scatter'&&<rect x={a.left-5} y={a.height-a.bottom+5} width={a.width-a.left-a.right+10} height="25" fill="#f7faf8"/>}
 {v.type!=='scatter'&&v.labels.map((label,i)=>i%Math.max(1,Math.ceil(v.labels.length/10))===0?<text key={i} x={a.x(i)} y={a.height-a.bottom+24} textAnchor="middle">{label.length>12?label.slice(0,11)+'…':label}</text>:null)}
 {v.series.map((s,k)=><g key={k} fill={colors[k]} stroke={colors[k]}>{v.type==='line'&&segments(s.values).map((points,i)=><polyline key={i} points={points.join(' ')} fill="none" strokeWidth="2.2"/>)}{s.values.map((n,i)=>{if(n===null)return null;const title=`${v.labels[i]} · ${s.name}: ${n}`;
 if(v.type==='bar'){const width=(a.width-a.left-a.right)/v.labels.length*.72/v.series.length;return <rect key={i} x={a.x(i)-width*v.series.length/2+k*width} y={a.y(Math.max(0,n))} width={Math.max(.5,width-1)} height={Math.abs(a.y(n)-a.y(0))} opacity=".85"><title>{title}</title></rect>}
 return <circle key={i} cx={a.x(xs[i])} cy={a.y(n)} r={v.type==='scatter'?4:3}><title>{title}</title></circle>})}</g>)}
 </svg><div className="chat-chart-legend">{v.series.map((s,i)=><span key={i}><i style={{background:colors[i]}}/>{s.name}</span>)}</div><details className="chat-data-table"><summary>{ui('查看圖表數據')}</summary><div className="chat-table-scroll"><table><thead><tr><th>{v.xLabel??'x'}</th>{v.series.map((s,i)=><th key={i}>{s.name}</th>)}</tr></thead><tbody>{v.labels.map((l,i)=><tr key={i}><th>{l}</th>{v.series.map((s,k)=><td key={k}>{s.values[i]??'—'}</td>)}</tr>)}</tbody></table></div></details></>;
}
function Plot({v}:{v:PlotSpec}){const a=axes(v.xMin,v.xMax,v.yMin,v.yMax);return <><svg viewBox={`0 0 ${a.width} ${a.height}`} role="img" aria-label={v.title}><Grid a={a} {...v} xLabel={v.xLabel??'x'} yLabel={v.yLabel??'y'}/>{v.functions.map((f,k)=><g key={k}>{samplePlot(f.expression,v.xMin,v.xMax,v.yMin,v.yMax).map((group,i)=><polyline key={i} points={group.map(p=>`${a.x(p.x)},${a.y(p.y)}`).join(' ')} fill="none" stroke={colors[k]} strokeWidth="2.4"/>)}</g>)}</svg><div className="chat-chart-legend">{v.functions.map((f,i)=><span key={i}><i style={{background:colors[i]}}/>{f.label??f.expression}</span>)}</div><p className="chat-visual-note">{ui('函數按指定範圍取樣；三角函數使用弧度。')}</p></>}
function Geometry({v}:{v:GeometrySpec}){
 const xs=[...v.points.map(p=>p.x),...(v.circles??[]).flatMap(c=>[c.x-c.r,c.x+c.r])],ys=[...v.points.map(p=>p.y),...(v.circles??[]).flatMap(c=>[c.y-c.r,c.y+c.r])];
 const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys),scale=Math.min(540/Math.max(1,maxX-minX),300/Math.max(1,maxY-minY));
 const x=(n:number)=>340+(n-(minX+maxX)/2)*scale,y=(n:number)=>190-(n-(minY+maxY)/2)*scale;
 return <><svg viewBox="0 0 680 380" role="img" aria-label={v.title}>{v.circles?.map((c,i)=><g key={i}><circle cx={x(c.x)} cy={y(c.y)} r={c.r*scale} fill="#e8f2ec" stroke="#2c6854" strokeWidth="2"/><text x={x(c.x)+9} y={y(c.y)-9}>{c.label}</text></g>)}{v.paths.map((path,i)=>{const points=path.points.map(id=>v.points.find(p=>p.id===id)!);return path.closed?<polygon key={i} points={points.map(p=>`${x(p.x)},${y(p.y)}`).join(' ')} fill="#2c685410" stroke="#2c6854" strokeWidth="2" strokeDasharray={path.dashed?'5 5':undefined}/>:<polyline key={i} points={points.map(p=>`${x(p.x)},${y(p.y)}`).join(' ')} fill="none" stroke="#2c6854" strokeWidth="2" strokeDasharray={path.dashed?'5 5':undefined}/>})}{v.points.map(p=><g key={p.id}><circle cx={x(p.x)} cy={y(p.y)} r="3.5" fill="#2c6854"/><text x={x(p.x)+8} y={y(p.y)-9}>{p.id}</text></g>)}</svg><p className="chat-visual-note">{ui('幾何示意圖；長度與角度以題目標示為準。')}</p><details className="chat-data-table"><summary>{ui('查看座標資料')}</summary><ul>{v.points.map(p=><li key={p.id}>{p.id}: ({p.x}, {p.y})</li>)}</ul></details></>;
}
function wrapLabel(label:string,max=22){
 // SVG nodes have a fixed width. CJK glyphs take about twice the space of
 // Latin glyphs; preserve provider line breaks rather than counting characters.
 const lines:string[]=[];let line='',units=0;
 for(const char of label.replace(/\r\n?/g,'\n')){if(char==='\n'){lines.push(line);line='';units=0;continue}const width=/[^\u0000-\u00ff]/.test(char)?2:1;if(units+width>max&&line){lines.push(line);line='';units=0}line+=char;units+=width}
 if(line||!lines.length)lines.push(line);if(lines.length>3)lines.splice(2,lines.length-2,Array.from(lines[2]).slice(0,-1).join('')+'…');return lines;
}
function Diagram({v}:{v:DiagramSpec}){
 const marker=useId().replace(/:/g,'');const levels=new Map(v.nodes.map(n=>[n.id,0]));
 // Bounded relaxation lays out DAGs; cyclic flow diagrams fall back to a grid.
 let changed=false;for(let i=0;i<v.nodes.length;i++){changed=false;for(const e of v.edges){const from=levels.get(e.from)!,to=levels.get(e.to)!;if(to<=from){levels.set(e.to,from+1);changed=true}}if(!changed)break}
 if(changed)for(const [i,n] of v.nodes.entries())levels.set(n.id,Math.floor(i/3));
 const groups=Array.from({length:Math.max(...levels.values())+1},(_,level)=>v.nodes.filter(n=>levels.get(n.id)===level));
 const horizontal=v.layout==='mindmap',width=horizontal?Math.max(680,groups.length*210+40):Math.max(680,...groups.map(g=>g.length*190+40)),height=horizontal?Math.max(300,...groups.map(g=>g.length*100+40)):Math.max(300,groups.length*110+40);
 const positions=new Map(v.nodes.map(n=>{const level=levels.get(n.id)!,group=groups[level],index=group.indexOf(n);return [n.id,horizontal?{x:120+level*210,y:height/2+(index-(group.length-1)/2)*100}:{x:width/2+(index-(group.length-1)/2)*190,y:65+level*110}]}));
 return <><svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={v.title}><defs><marker id={marker} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#759882"/></marker></defs>{v.edges.map((e,i)=>{const a=positions.get(e.from)!,b=positions.get(e.to)!,forward=horizontal?b.x>=a.x:b.y>=a.y;const start=horizontal?{x:a.x+(forward?78:-78),y:a.y}:{x:a.x,y:a.y+(forward?30:-30)},end=horizontal?{x:b.x+(forward?-81:81),y:b.y}:{x:b.x,y:b.y+(forward?-33:33)};
 const d=horizontal?`M${start.x},${start.y} C${(start.x+end.x)/2},${start.y} ${(start.x+end.x)/2},${end.y} ${end.x},${end.y}`:`M${start.x},${start.y} C${start.x},${(start.y+end.y)/2} ${end.x},${(start.y+end.y)/2} ${end.x},${end.y}`;
 return <g key={i}><path d={d} fill="none" stroke="#759882" strokeWidth="1.8" markerEnd={`url(#${marker})`}/>{e.label&&<text x={(start.x+end.x)/2} y={(start.y+end.y)/2-7} textAnchor="middle" className="diagram-edge-label">{wrapLabel(e.label,horizontal?8:20).map((line,k)=><tspan key={k} x={(start.x+end.x)/2} dy={k?11:0}>{line}</tspan>)}</text>}</g>})}{v.nodes.map((n,i)=>{const p=positions.get(n.id)!;return <g key={n.id}><rect x={p.x-78} y={p.y-30} width="156" height="60" rx="12" fill={i===0?'#e2eee6':'#fff'} stroke="#a7c4b0"/><text x={p.x} y={p.y-((wrapLabel(n.label).length-1)*7)} textAnchor="middle" fill="#284e3b">{wrapLabel(n.label).map((line,k)=><tspan key={k} x={p.x} dy={k?15:0}>{line}</tspan>)}</text><title>{n.label}</title></g>})}</svg><details className="chat-data-table"><summary>{ui('查看概念關係文字')}</summary><ul>{v.nodes.map(n=><li key={n.id}>{n.label}</li>)}{v.edges.map((e,i)=><li key={i}>{v.nodes.find(n=>n.id===e.from)!.label} → {v.nodes.find(n=>n.id===e.to)!.label}{e.label&&` (${e.label})`}</li>)}</ul></details></>;
}
function Element({e,x,y}:{e:CircuitElement;x:number;y:number}){return <g stroke="#315c47" strokeWidth="2" fill="white"><line x1={x-40} x2={x-23} y1={y} y2={y}/><line x1={x+23} x2={x+40} y1={y} y2={y}/>{e.type==='resistor'?<rect x={x-23} y={y-11} width="46" height="22"/>:e.type==='switch'?<><circle cx={x-23} cy={y} r="2"/><circle cx={x+23} cy={y} r="2"/><line x1={x-23} y1={y} x2={x+23} y2={e.open?y-20:y}/></>:<><circle cx={x} cy={y} r="19"/>{e.type==='ammeter'?<text x={x} y={y+5} textAnchor="middle" fill="#315c47" stroke="none" fontSize="16">A</text>:<><line x1={x-13} y1={y-13} x2={x+13} y2={y+13}/><line x1={x-13} y1={y+13} x2={x+13} y2={y-13}/></>}</>}<text x={x} y={y-29} textAnchor="middle" fill="#315c47" stroke="none">{e.label}</text></g>}
function Circuit({v}:{v:CircuitSpec}){
 const branches=v.layout==='series'?[v.components!]:v.branches!,top=80,bottom=v.layout==='series'?260:80+(branches.length-1)*100,returnY=v.layout==='parallel'?bottom+65:bottom,height=returnY+70,sourceY=(top+returnY)/2;
 return <><svg viewBox={`0 0 760 ${height}`} role="img" aria-label={v.title}><g stroke="#315c47" strokeWidth="2" fill="none"><path d={`M70,${sourceY-8} V${top} H150 M70,${sourceY+8} V${returnY} H700 V${top}`}/><line x1="48" x2="92" y1={sourceY-8} y2={sourceY-8}/><line x1="57" x2="83" y1={sourceY+8} y2={sourceY+8}/>{v.layout==='parallel'&&<line x1="150" x2="150" y1={top} y2={bottom}/>}</g><text x="20" y={sourceY-20}>+</text><text x="18" y={sourceY+32}>−</text><text x="15" y={sourceY+55}>{v.sourceLabel}</text>
 {branches.map((branch,j)=>{const y=top+j*100,spacing=550/branch.length;return <g key={j}><line x1="150" x2="700" y1={y} y2={y} stroke="#315c47" strokeWidth="2"/>{branch.map((e,i)=><g key={i}><rect x={150+spacing*(i+.5)-41} y={y-23} width="82" height="46" fill="#f7faf8"/><Element e={e} x={150+spacing*(i+.5)} y={y}/></g>)}</g>})}
 {v.layout==='series'&&v.voltmeterAcross!==undefined&&(()=>{const spacing=550/v.components!.length,x=150+spacing*(v.voltmeterAcross!+.5);return <g stroke="#315c47" strokeWidth="2" fill="white"><path d={`M${x-40},${top} V160 H${x-20} M${x+40},${top} V160 H${x+20}`} fill="none"/><circle cx={x} cy="160" r="20"/><text x={x} y="166" textAnchor="middle" fill="#315c47" stroke="none" fontSize="16">V</text><circle cx={x-40} cy={top} r="3" fill="#315c47"/><circle cx={x+40} cy={top} r="3" fill="#315c47"/></g>})()}
 </svg><p className="chat-visual-note">{ui('基礎電路示意，並非仿真。元件數值以標籤為準。')}</p><details className="chat-data-table"><summary>{ui('查看電路連接文字')}</summary><p>{ui(v.layout==='series'?'串聯':'並聯')} · {v.sourceLabel}</p><ol>{branches.map((b,i)=><li key={i}>{b.map(e=>`${ui(({resistor:'電阻',lamp:'燈泡',switch:'開關',ammeter:'電流表'})[e.type])} ${e.label}${e.type==='switch'?` (${ui(e.open?'斷開':'閉合')})`:''}`).join(' → ')}</li>)}</ol>{v.voltmeterAcross!==undefined&&<p>{ui('電壓表跨接：{0}',[v.components![v.voltmeterAcross].label])}</p>}</details></>;
}
function Drawing({v}:{v:VisualSpec}){return v.kind==='chart'?<Chart v={v}/>:v.kind==='plot'?<Plot v={v}/>:v.kind==='geometry'?<Geometry v={v}/>:v.kind==='diagram'?<Diagram v={v}/>:<Circuit v={v}/>}
function Zoom({title,children,onClose}:{title:string;children:ReactNode;onClose:()=>void}){const ref=useRef<HTMLDialogElement>(null);useEffect(()=>{const d=ref.current!;d.showModal();return()=>d.close()},[]);return <dialog className="modal chat-visual-dialog" ref={ref} onCancel={e=>{e.preventDefault();onClose()}}><header className="modal-header"><h2>{title}</h2><button className="btn secondary" onClick={onClose}>{ui('關閉')}</button></header><div className="modal-body">{children}</div></dialog>}
export function ChatVisual({value:v}:{value:VisualSpec}){
 useInterfaceLanguage();const ref=useRef<HTMLDivElement>(null),[zoom,setZoom]=useState(false),[error,setError]=useState('');
 async function download(png=false){try{const svg=ref.current?.querySelector('svg');if(!svg)return;const clone=svg.cloneNode(true) as SVGSVGElement;clone.setAttribute('xmlns','http://www.w3.org/2000/svg');clone.querySelectorAll('text').forEach(t=>{t.setAttribute('font-family','Arial, sans-serif');if(!t.hasAttribute('fill'))t.setAttribute('fill','#344d3b');if(!t.hasAttribute('font-size'))t.setAttribute('font-size','12')});
 const data=new XMLSerializer().serializeToString(clone),blob=new Blob([data],{type:'image/svg+xml;charset=utf-8'});let output=blob;
 if(png){
  const url=URL.createObjectURL(blob);
  try{
   const image=new Image();await new Promise<void>((resolve,reject)=>{image.onload=()=>resolve();image.onerror=()=>reject(new Error('Image export failed'));image.src=url});const vb=svg.viewBox.baseVal,scale=Math.min(2,2048/Math.max(vb.width,vb.height)),canvas=document.createElement('canvas');canvas.width=Math.round(vb.width*scale);canvas.height=Math.round(vb.height*scale);const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Canvas unavailable');ctx.fillStyle='#f7faf8';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);output=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('Export failed')),'image/png'));
  }finally{URL.revokeObjectURL(url)}
 }
 await saveBlob(output, `HOKSE-${v.kind}.${png ? 'png' : 'svg'}`);setError('');
 }catch{setError(ui('暫時無法下載，請使用另一種格式。'))}}
 return <figure className="chat-visual" ref={ref}><header><strong>{v.title}</strong><div><button type="button" onClick={()=>setZoom(true)}>{ui('放大')}</button><button type="button" onClick={()=>void download()} aria-label={ui('下載 {0} SVG',[v.title])}>SVG</button><button type="button" onClick={()=>void download(true)} aria-label={ui('下載 {0} PNG',[v.title])}>PNG</button></div></header><Drawing v={v}/>{v.caption&&<figcaption>{v.caption}</figcaption>}{error&&<p role="status">{error}</p>}{zoom&&<Zoom title={v.title} onClose={()=>setZoom(false)}><Drawing v={v}/></Zoom>}</figure>;
}
