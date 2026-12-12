import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { NODE_CATALOG, NODE_CATALOG_MAP, getNodeSubtitleSummary } from '../src/data/nodeCatalog.ts';
import { getNodeDocumentation } from '../src/data/nodeDocs.ts';
import { executeWorkflow } from '../src/engine/executor.ts';

const EXPECTED_SOCIAL_TYPES = [
  'telegram',
  'bluesky',
  'youtube',
  'instagram',
  'facebook',
  'threads',
  'tiktok',
  'linkedin',
  'x_twitter',
];

test('all social platform nodes exist in catalog, subtitle summaries, and documentation', () => {
  for (const type of EXPECTED_SOCIAL_TYPES) {
    const def = NODE_CATALOG_MAP[type];
    assert.ok(def, `Missing NODE_CATALOG_MAP entry for ${type}`);
    assert.equal(def.category, 'integration', `Expected integration category for ${type}`);
    assert.ok(
      NODE_CATALOG.some((item) => item.type === type),
      `Missing NODE_CATALOG array entry for ${type}`
    );

    const summary = getNodeSubtitleSummary(type, def.defaultParams);
    assert.ok(summary.length > 0, `Expected non-empty subtitle summary for ${type}`);

    const doc = getNodeDocumentation(type);
    assert.ok(doc.title.length > 0 && doc.overview.length > 0 && doc.steps.length >= 3, `Expected docs for ${type}`);
  }
});

test('credentials presets and server http-proxy include all 8 new social platforms and bluesky_session support', () => {
  const credentialsSrc = fs.readFileSync('src/components/CredentialsView.tsx', 'utf8');
  for (const id of ['bluesky', 'youtube', 'instagram', 'facebook', 'threads', 'tiktok', 'linkedin', 'x_twitter']) {
    assert.ok(credentialsSrc.includes(`id: '${id}'`), `Missing credential preset id '${id}'`);
  }
  const serverSrc = fs.readFileSync('server.ts', 'utf8');
  assert.ok(serverSrc.includes("credentialQueryParam === 'bluesky_session'"), 'Expected server.ts to support bluesky_session');
});

async function runSingleSocialNode(nodeType, parameters, credentials, mockHandler) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const result = await mockHandler(url, body);
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  try {
    const workflow = {
      id: 'wf_social_test',
      name: 'Social Test',
      description: '',
      active: false,
      flowType: 'standard',
      nodes: [
        {
          id: 'n_trigger',
          type: 'manual_trigger',
          name: 'Trigger',
          position: { x: 0, y: 0 },
          parameters: {
            samplePayload: JSON.stringify([
              {
                text: 'Hello A2U',
                title: 'Launch Video',
                description: 'Official clip',
                comment: 'Nice!',
                caption: 'Product drop',
                mediaUrl: 'https://cdn.example.com/photo.jpg',
                videoUrl: 'https://cdn.example.com/clip.mp4',
                message: 'Page update',
                videoId: 'vid_123',
              },
            ]),
          },
        },
        {
          id: 'n_social',
          type: nodeType,
          name: 'Social',
          position: { x: 240, y: 0 },
          parameters,
        },
      ],
      edges: [
        {
          id: 'e1',
          source: 'n_trigger',
          sourceHandle: 'main',
          target: 'n_social',
          targetHandle: 'main',
        },
      ],
      groups: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    return await executeWorkflow({ workflow, credentials, allWorkflows: [workflow] });
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('Bluesky node exchanges session with redacted credential via bluesky_session and creates ATProto post record', async () => {
  const calls = [];
  const exec = await runSingleSocialNode(
    'bluesky',
    {
      action: 'create_post',
      pdsUrl: 'https://bsky.social',
      text: '{{ $json.text }}',
      linkUrl: 'https://example.com/launch',
      langs: 'en',
      credentialId: 'cred_bsky',
    },
    [
      {
        id: 'cred_bsky',
        name: 'Bluesky',
        type: 'basic_auth',
        provider: 'Bluesky (AT Protocol)',
        username: 'a2u.bsky.social',
        value: '',
        hasValue: true,
        createdAt: new Date().toISOString(),
      },
    ],
    async (_url, req) => {
      calls.push(req);
      if (req.url.endsWith('com.atproto.server.createSession')) {
        return { status: 200, data: { accessJwt: 'jwt_test_123', did: 'did:plc:abc123', handle: 'a2u.bsky.social' } };
      }
      if (req.url.endsWith('com.atproto.repo.createRecord')) {
        return { status: 200, data: { uri: 'at://did:plc:abc123/app.bsky.feed.post/3k', cid: 'bafy123' } };
      }
      throw new Error(`Unexpected proxy call: ${req.url}`);
    }
  );

  assert.equal(exec.status, 'success');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].credentialQueryParam, 'bluesky_session');
  assert.equal(calls[0].credentialId, 'cred_bsky');
  assert.equal(calls[1].headers.Authorization, 'Bearer jwt_test_123');
  assert.equal(calls[1].body.repo, 'did:plc:abc123');
  assert.equal(calls[1].body.record.$type, 'app.bsky.feed.post');
  assert.equal(calls[1].body.record.text, 'Hello A2U');
  assert.equal(calls[1].body.record.embed.$type, 'app.bsky.embed.external');
});

test('Instagram, Threads, LinkedIn, YouTube, Facebook, TikTok, and X nodes invoke official APIs with expected payloads', async () => {
  const mkCred = (id, type = 'bearer_token') => ({
    id,
    name: id,
    type,
    value: 'tok_test',
    hasValue: true,
    createdAt: new Date().toISOString(),
  });

  // Instagram 2-step publish
  const igCalls = [];
  const igExec = await runSingleSocialNode(
    'instagram',
    { action: 'publish_media', igUserId: '1784140001', mediaType: 'IMAGE', mediaUrl: '{{ $json.mediaUrl }}', caption: '{{ $json.caption }}', credentialId: 'c_ig' },
    [mkCred('c_ig')],
    async (_u, req) => {
      igCalls.push(req);
      return req.url.endsWith('/media')
        ? { status: 200, data: { id: 'creation_99' } }
        : { status: 200, data: { id: 'ig_media_777' } };
    }
  );
  assert.equal(igExec.status, 'success');
  assert.equal(igCalls.length, 2);
  assert.equal(igCalls[1].body.creation_id, 'creation_99');

  // Threads 2-step publish
  const thCalls = [];
  const thExec = await runSingleSocialNode(
    'threads',
    { action: 'create_post', threadsUserId: 'me', mediaType: 'TEXT', text: '{{ $json.text }}', credentialId: 'c_th' },
    [mkCred('c_th')],
    async (_u, req) => {
      thCalls.push(req);
      return req.url.endsWith('/threads')
        ? { status: 200, data: { id: 'th_container_1' } }
        : { status: 200, data: { id: 'th_post_2' } };
    }
  );
  assert.equal(thExec.status, 'success');
  assert.equal(thCalls[1].body.creation_id, 'th_container_1');

  // LinkedIn REST post with x-restli-id header
  const liExec = await runSingleSocialNode(
    'linkedin',
    { action: 'create_post', authorUrn: 'urn:li:person:alice123', text: '{{ $json.text }}', visibility: 'PUBLIC', credentialId: 'c_li' },
    [mkCred('c_li')],
    async (_u, req) => {
      assert.equal(req.url, 'https://api.linkedin.com/rest/posts');
      assert.equal(req.headers['LinkedIn-Version'], '202411');
      return { status: 201, headers: { 'x-restli-id': 'urn:li:share:555' }, data: '' };
    }
  );
  assert.equal(liExec.status, 'success');
  assert.equal(liExec.nodeResults.n_social.outputByHandle.main[0].json.postId, 'urn:li:share:555');

  // YouTube, Facebook, TikTok, X
  const ytExec = await runSingleSocialNode(
    'youtube',
    { action: 'list_channel', channelId: 'UC_test', credentialId: 'c_yt' },
    [mkCred('c_yt')],
    async (_u, req) => {
      assert.ok(req.url.startsWith('https://www.googleapis.com/youtube/v3/channels?'));
      return { status: 200, data: { items: [{ id: 'UC_test' }] } };
    }
  );
  assert.equal(ytExec.status, 'success');

  const fbExec = await runSingleSocialNode(
    'facebook',
    { action: 'create_post', pageId: '100200', message: '{{ $json.message }}', credentialId: 'c_fb' },
    [mkCred('c_fb')],
    async (_u, req) => {
      assert.equal(req.url, 'https://graph.facebook.com/v21.0/100200/feed');
      return { status: 200, data: { id: '100200_1' } };
    }
  );
  assert.equal(fbExec.status, 'success');

  const ttExec = await runSingleSocialNode(
    'tiktok',
    { action: 'publish_video_url', title: '{{ $json.title }}', videoUrl: '{{ $json.videoUrl }}', privacyLevel: 'SELF_ONLY', credentialId: 'c_tt' },
    [mkCred('c_tt')],
    async (_u, req) => {
      assert.equal(req.url, 'https://open.tiktokapis.com/v2/post/publish/video/init/');
      assert.equal(req.body.source_info.source, 'PULL_FROM_URL');
      return { status: 200, data: { data: { publish_id: 'v_pub_1' } } };
    }
  );
  assert.equal(ttExec.status, 'success');

  const xExec = await runSingleSocialNode(
    'x_twitter',
    { action: 'create_post', text: '{{ $json.text }}', credentialId: 'c_x' },
    [mkCred('c_x')],
    async (_u, req) => {
      assert.equal(req.url, 'https://api.x.com/2/tweets');
      assert.equal(req.body.text, 'Hello A2U');
      return { status: 201, data: { data: { id: '19001', text: 'Hello A2U' } } };
    }
  );
  assert.equal(xExec.status, 'success');
  assert.equal(xExec.nodeResults.n_social.outputByHandle.main[0].json.id, '19001');
});

test('Social nodes reject unsafe URLs and incomplete URNs before network dispatch', async () => {
  const badBsky = await runSingleSocialNode(
    'bluesky',
    { action: 'get_profile', pdsUrl: 'javascript:alert(1)', handle: 'a.bsky.social' },
    [],
    async () => {
      throw new Error('Should not have called proxy');
    }
  );
  assert.equal(badBsky.status, 'error');

  const badLi = await runSingleSocialNode(
    'linkedin',
    { action: 'create_post', authorUrn: 'urn:li:person:', text: 'Hello', credentialId: 'c_li' },
    [{ id: 'c_li', name: 'LI', type: 'bearer_token', value: 'tok', hasValue: true, createdAt: new Date().toISOString() }],
    async () => {
      throw new Error('Should not have called proxy');
    }
  );
  assert.equal(badLi.status, 'error');
});
