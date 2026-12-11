import test from 'node:test';import assert from 'node:assert/strict';
import {captureGraph,initialHistory,recordGraph,moveHistory,copyGraph,pasteGraph} from '../src/utils/editorHistory.ts';
const n=(id,x=0)=>({id,type:'code',name:id,position:{x,y:0},parameters:{jsCode:'return items;'}});
const edge=(id,source,target)=>({id,source,target,sourceHandle:'main',targetHandle:'main'});
const graph={nodes:[n('a'),n('b'),n('c')],edges:[edge('ab','a','b'),edge('bc','b','c')],groups:[]};
test('history snapshots immutable and redo discarded by a new edit',()=>{
 const h=initialHistory(captureGraph(graph));const next=recordGraph(h,captureGraph({...graph,nodes:[n('a',40)]}));
 assert.equal(next.cursor,1);assert.equal(h.frames.length,1);
 const undone=moveHistory(next,-1);assert.equal(undone.frames[undone.cursor].graph.nodes.length,3);
 assert.equal(moveHistory(undone,1).cursor,1);
 const branched=recordGraph(undone,captureGraph({...graph,nodes:[n('a',80)]}));
 assert.equal(branched.frames.length,2);assert.equal(branched.frames[1].graph.nodes[0].position.x,80);
 assert.equal(moveHistory(branched,1),branched);
});
test('history bounded and unchanged graph is not a new revision',()=>{
 let h=initialHistory(captureGraph(graph));assert.equal(recordGraph(h,captureGraph(graph)),h);
 for(let i=1;i<60;i++)h=recordGraph(h,captureGraph({...graph,nodes:[n('a',i)]}));
 assert.equal(h.frames.length,30);assert.equal(h.cursor,29);
});
test('copy paste keeps internal edges only and regenerates IDs',()=>{
 const c=copyGraph(graph,['a','b']);assert.equal(c.edges.length,1);
 let i=0;const p=pasteGraph(c,()=>String(++i));
 assert.deepEqual(p.nodes.map(n=>n.id),['1','2']);assert.equal(p.edges[0].source,'1');assert.equal(p.edges[0].target,'2');
 assert.equal(p.nodes[0].position.x,40);assert.equal(graph.nodes[0].position.x,0);
 assert.equal(p.nodes[0].parameters.jsCode,'return items;');
});
