export type Rect={x:number;y:number;width:number;height:number};
export type Point={x:number;y:number};
export function minimapBounds(rects:Rect[]):Rect{
 let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
 for(const r of rects){
  if(![r.x,r.y,r.width,r.height].every(Number.isFinite)||r.width<=0||r.height<=0)continue;
  minX=Math.min(minX,r.x);minY=Math.min(minY,r.y);
  maxX=Math.max(maxX,r.x+r.width);maxY=Math.max(maxY,r.y+r.height);
 }
 if(!Number.isFinite(minX))return {x:-40,y:-40,width:400,height:260};
 const pad=40;
 return {x:minX-pad,y:minY-pad,width:Math.max(300,maxX-minX+2*pad),height:Math.max(200,maxY-minY+2*pad)};
}
export function centerCanvas(point:Point,viewport:{width:number;height:number},zoom:number):Point{
 return {x:viewport.width/2-point.x*zoom,y:viewport.height/2-point.y*zoom};
}
export function canvasViewport(pan:Point,viewport:{width:number;height:number},zoom:number):Rect{
 return {x:-pan.x/zoom,y:-pan.y/zoom,width:viewport.width/zoom,height:viewport.height/zoom};
}
export function findCanvasNodes<T extends {id:string;name:string;type:string}>(nodes:T[],query:string):T[]{
 const q=query.trim().toLowerCase();
 return q?nodes.filter(n=>[n.name,n.type,n.id].some(s=>s.toLowerCase().includes(q))).slice(0,30):[];
}
