import {test} from 'node:test';
import assert from 'node:assert/strict';
import {highlightJavaScript} from '../src/components/JavaScriptCodeField';
test('highlighting preserves every source character',()=>{
 for(const source of ['', 'const x = 42; // comment\nreturn "hello";', '<script>alert(1)</script>', 'Монгол хэл\n\t', '/* unfinished', 'const s = "escaped\\\"quote";']){
  assert.equal(highlightJavaScript(source).map(t=>t.text).join(''),source);
 }
});
test('keywords, strings, numbers and comments have distinct colors',()=>{
 const tokens=highlightJavaScript('const x = 42; // comment\nreturn "hello";');
 for(const [word,color] of [['const','#c4b5fd'],['42','#fbbf24'],['// comment','#94a3b8'],['"hello"','#86efac']]){
  assert.equal(tokens.find(t=>t.text===word)?.color,color);
 }
});
