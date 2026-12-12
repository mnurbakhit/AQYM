import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const home = readFileSync(new URL('../src/components/AqymHomePage.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');

test('signature public shell retains authentication entry point', () => {
  assert.match(home, /data-testid="signature-public" className="a2u-signature-public /);
  assert.match(home, /data-testid="home-signin"/);
  assert.match(home, /className="a2u-signature-header /);
});

test('signature styles cover both themes and keyboard focus', () => {
  assert.ok(css.includes('.a2u-signature-public {'));
  assert.ok(css.includes('.dark .a2u-signature-public {'));
  assert.ok(css.includes('.a2u-signature-public :is(button, a):focus-visible'));
  assert.ok(css.includes('[data-testid="workspace-shell"] .a2u-studio-node'));
});
