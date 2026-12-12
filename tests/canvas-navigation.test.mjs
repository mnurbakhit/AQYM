import test from 'node:test';
import assert from 'node:assert/strict';
import {minimapBounds,centerCanvas,canvasViewport,findCanvasNodes} from '../src/utils/canvasNavigation.ts';
test('minimap covers negative and distant nodes and ignores invalid bounds',()=>{
 const r=minimapBounds([{x:-900,y:-200,width:224,height:76},{x:8500,y:1500,width:260,height:130},{x:NaN,y:0,width:1,height:1}]);
 assert.ok(r.x<=-900&&r.y<=-200&&r.x+r.width>=8760&&r.y+r.height>=1630);
 assert.deepEqual(minimapBounds([]),{x:-40,y:-40,width:400,height:260});
});
test('centering and visible world rectangle agree at arbitrary zoom',()=>{
 const p={x:-520,y:1710},v={width:1100,height:720};
 for(const z of [.35,1,1.8]){
  const pan=centerCanvas(p,v,z),r=canvasViewport(pan,v,z);
  assert.ok(Math.abs(r.x+r.width/2-p.x)<1e-9);
  assert.ok(Math.abs(r.y+r.height/2-p.y)<1e-9);
 }
});
test('node search is case-insensitive, bounded and non-mutating',()=>{
 const nodes=Array.from({length:50},(_,i)=>({id:'n'+i,name:'Heartbeat '+i,type:'code'}));
 assert.equal(findCanvasNodes(nodes,' CODE ').length,30);
 assert.deepEqual(findCanvasNodes(nodes,'heartbeat 49'),[nodes[49]]);
 assert.deepEqual(findCanvasNodes(nodes,''),[]);
 assert.equal(nodes.length,50);
});
