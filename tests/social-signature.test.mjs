import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = path => readFileSync(new URL('../'+path, import.meta.url),'utf8');
test('social library includes existing catalog nodes and preserves permission checks', () => {
 const palette = read('src/components/NodePaletteDialog.tsx');
 const catalog = read('src/data/nodeCatalog.ts');
 for (const id of ['bluesky','telegram','youtube','instagram','facebook','threads','tiktok','linkedin','x_twitter']) {
   assert.ok(palette.includes("'"+id+"'"));
   assert.ok(catalog.includes("type: '"+id+"'"));
 }
 assert.ok(palette.indexOf('disabledSet.has(n.type)') < palette.indexOf("category === 'social' ?"));
 assert.ok(palette.indexOf('enabledCategories[n.category] === false') < palette.indexOf("category === 'social' ?"));
});
test('manual Meta executor rejects unsupported actions and insecure Instagram media', () => {
 const source = read('src/engine/executor.ts');
 assert.ok(source.includes("['list_media', 'get_account', 'publish_media'].includes(action)"));
 assert.ok(source.includes("['list_posts', 'post_photo', 'create_post'].includes(action)"));
 assert.ok(source.includes("parsedMediaUrl.protocol !== 'https:' || parsedMediaUrl.username || parsedMediaUrl.password"));
});
