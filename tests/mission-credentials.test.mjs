import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = p => readFileSync(new URL('../'+p, import.meta.url),'utf8');
test('social setup directory covers nine providers without claiming verification', () => {
 const source = read('src/components/CredentialsView.tsx');
 for (const id of ['bluesky','telegram','youtube','instagram','facebook','threads','tiktok','linkedin','x_twitter']) assert.ok(source.includes(id+': { url:'));
 assert.ok(source.includes('Saving a token does not verify access'));
 assert.ok(source.includes("type === 'basic_auth' && !username.trim()"));
});
test('Mission Control context retains workspace and workflow selectors', () => {
 const source = read('src/App.tsx');
 for (const id of ['workspace-shell','workflow-name','mission-context']) assert.ok(source.includes('data-testid="'+id+'"'));
 assert.ok(source.includes('activeWorkflow.nodes.length'));
 assert.ok(source.includes('activeWorkflow.edges.length'));
});
