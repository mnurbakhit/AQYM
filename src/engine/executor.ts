import {
  ConditionOperator,
  Credential,
  DataItem,
  ExecutionRecord,
  KeyValuePair,
  NodeExecutionResult,
  SetFieldAssignment,
  Workflow,
  WorkflowNode,
} from '../types/workflow';
import { paymentTriggerMode, standaloneNodeGateway } from '../data/billing';
import type { BillingReceipt, CheckoutSession } from '../data/billing';
import { NODE_CATALOG_MAP } from '../data/nodeCatalog';
import { fetchJsonSafe } from '../utils/apiClient';

function getPathValue(obj: unknown, pathExpr: string): unknown {
  if (!pathExpr) return undefined;
  const parts = pathExpr
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .filter(Boolean);
  let cur: unknown = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') {
      return undefined;
    }
    if (['__proto__','prototype','constructor'].includes(part) || !Object.prototype.hasOwnProperty.call(cur,part)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

export function resolveExpression(
  raw: string,
  item: DataItem,
  itemIndex: number,
  nodeOutputsByName: Record<string, DataItem[]>
): unknown {
  const trimmed = raw.trim();
  const singleExprMatch = trimmed.match(/^\{\{\s*(.+?)\s*\}\}$/);

  const evalExpr = (exprBody: string): unknown => {
    const clean = exprBody.trim();
    if (clean === '$now') return new Date().toISOString();
    if (clean === '$itemIndex') return itemIndex;
    if (clean === '$json') return item.json;
    if (clean.startsWith('$json.')) {
      return getPathValue(item.json, clean.slice(6));
    }
    const nodeMatch = clean.match(/^\$node\[['"](.+?)['"]\]\.json(?:\.(.+))?$/);
    if (nodeMatch) {
      const targetName = nodeMatch[1];
      const fieldPath = nodeMatch[2];
      const items = nodeOutputsByName[targetName];
      const first = items?.[0]?.json;
      return fieldPath ? getPathValue(first, fieldPath) : first;
    }
    // Unsupported arbitrary expressions are rejected, never evaluated in the browser.
    throw new Error('Unsupported expression. Use a JSON path or trusted Code Node.');
  };

  if (singleExprMatch) {
    return evalExpr(singleExprMatch[1]);
  }

  if (!raw.includes('{{')) {
    return raw;
  }

  return raw.replace(/\{\{\s*(.+?)\s*\}\}/g, (_full, inner: string) => {
    const val = evalExpr(inner);
    if (val === undefined || val === null) return '';
    if (typeof val === 'object') return JSON.stringify(val);
    return String(val);
  });
}

function evaluateCondition(
  leftRaw: unknown,
  operator: ConditionOperator,
  rightRaw: string
): boolean {
  const leftStr = leftRaw === undefined || leftRaw === null ? '' : String(leftRaw);
  const leftNum = Number(leftRaw);
  const rightNum = Number(rightRaw);

  switch (operator) {
    case 'equals':
      return leftStr === rightRaw;
    case 'not_equals':
      return leftStr !== rightRaw;
    case 'contains':
      return leftStr.toLowerCase().includes(rightRaw.toLowerCase());
    case 'not_contains':
      return !leftStr.toLowerCase().includes(rightRaw.toLowerCase());
    case 'gt':
      return !Number.isNaN(leftNum) && !Number.isNaN(rightNum) && leftNum > rightNum;
    case 'lt':
      return !Number.isNaN(leftNum) && !Number.isNaN(rightNum) && leftNum < rightNum;
    case 'gte':
      return !Number.isNaN(leftNum) && !Number.isNaN(rightNum) && leftNum >= rightNum;
    case 'lte':
      return !Number.isNaN(leftNum) && !Number.isNaN(rightNum) && leftNum <= rightNum;
    case 'is_empty':
      return leftRaw === undefined || leftRaw === null || leftStr.trim() === '';
    case 'not_empty':
      return leftRaw !== undefined && leftRaw !== null && leftStr.trim() !== '';
    case 'regex':
      try {
        return new RegExp(rightRaw).test(leftStr);
      } catch {
        return false;
      }
    default:
      return false;
  }
}

async function proxyHttp(args: {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  credentialId?: string;
  credentialQueryParam?: 'trello' | 'bluesky_session';
}, signal?: AbortSignal) {
  const { data: payload } = await fetchJsonSafe<{
    status: number;
    statusText?: string;
    headers?: Record<string, string>;
    data?: unknown;
    durationMs?: number;
    error?: string;
  }>(
    '/api/http-proxy',
    {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: args.url,
        method: args.method || 'GET',
        headers: args.headers || {},
        body: args.body,
        ...(args.credentialId ? { credentialId: args.credentialId } : {}),
        ...(args.credentialQueryParam ? { credentialQueryParam: args.credentialQueryParam } : {}),
      }),
    },
    { attachAuth: true }
  );
  if (payload.status >= 400) {
    const detail =
      typeof payload.data === 'object' && payload.data !== null
        ? JSON.stringify(payload.data).slice(0, 200)
        : String(payload.data || '').slice(0, 200);
    throw new Error(`HTTP ${payload.status} ${payload.statusText || ''}: ${detail}`.trim());
  }
  return payload;
}

function applyCredentialToHeaders(
  cred: Credential | undefined,
  headers: Record<string, string>
) {
  if (!cred || !cred.value) return;
  if (cred.type === 'bearer_token') {
    headers['Authorization'] = `Bearer ${cred.value}`;
  } else if (cred.type === 'api_key_header') {
    headers[cred.headerName || 'X-API-Key'] = cred.value;
  } else if (cred.type === 'basic_auth') {
    headers['Authorization'] = `Basic ${btoa(`${cred.username || ''}:${cred.value}`)}`;
  }
}

async function aiModel(args: {
  provider: string;
  model: string;
  prompt: string;
  systemPrompt?: string;
  jsonMode?: boolean;
  credential?: Credential;
}, signal?: AbortSignal): Promise<{ text: string; parsedJson?: unknown; model: string; provider: string }> {
  const {provider,model,prompt,systemPrompt,jsonMode,credential}=args;
  const {data}=await fetchJsonSafe<{model:string;provider:string;text:string;parsedJson?:unknown}>('/api/ai/gemini',{
    method:'POST',signal,headers:{'Content-Type':'application/json'},
    body:JSON.stringify({provider,model,prompt,systemInstruction:systemPrompt,credentialId:credential?.id,responseMimeType:jsonMode?'application/json':'text/plain'})
  },{retries:0});
  return {text:data.text,parsedJson:data.parsedJson,model:data.model,provider:data.provider};
}

async function executeSingleNode(
  node: WorkflowNode,
  inputItems: DataItem[],
  inputsByHandle: Record<string, DataItem[]>,
  credentials: Credential[],
  nodeOutputsByName: Record<string, DataItem[]>,
  allWorkflows: Workflow[],
  currentWorkflowId: string,
  recursionDepth: number,
  webhookOverridePayload?: unknown,
  signal?: AbortSignal,
  policy?: { disabledConnectorTypes: string[]; codeNodeEnabled: boolean; codeNodeDeniedReason?: string }
): Promise<Record<string, DataItem[]>> {
  const params = node.parameters || {};
  signal?.throwIfAborted();
  const callProxyHttp = (args: Parameters<typeof proxyHttp>[0]) => proxyHttp(args, signal);
  const callAiModel = (args: Parameters<typeof aiModel>[0]) => aiModel(args, signal);

  if (node.disabled) {
    return { main: inputItems };
  }

  const findCred = () =>
    credentials.find((c) => c.id === String(params.credentialId || ''));

  switch (node.type) {
    case 'stripe_payment':
    case 'paypal_payment':
    case 'qpay_payment':
    case 'hipay_payment':
    case 'custom_payment': {
      const gateway = standaloneNodeGateway(node.type);
      const output: DataItem[] = [];
      for (const [index, item] of inputItems.entries()) {
        const read = (key: string) => String(resolveExpression(String(params[key] ?? ''), item, index, nodeOutputsByName) ?? '').trim();
        const { data: checkout } = await fetchJsonSafe<CheckoutSession>('/api/billing/standalone', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ gateway, connectionId: params.connectionId, amount: read('amount'), description: read('description'), reference: read('reference') }), signal,
        }, { retries: 0 });
        output.push({ ...item, json: { ...item.json, checkout } });
      }
      return { main: output };
    }

    case 'payment_received':
    case 'test_payment_received':
      return { main: [{ json: { payment: { reference: 'sample-reference', status: 'sample', gateway: params.gateway || 'stripe',
        mode: paymentTriggerMode(node.type), simulated: true } } }] };

    case 'stripe_checkout':
    case 'paypal_checkout':
    case 'qpay_checkout':
    case 'hipay_checkout':
    case 'payment_checkout':
      throw new Error('Usage-plan checkout is available on the A2U website. Use a merchant Payment node for your workflow.');

    case 'verify_payment':
    case 'payment_status': {
      const output: DataItem[] = [];
      for (const [index, item] of inputItems.entries()) {
        const orderId = String(resolveExpression(String(params.orderId || ''), item, index, nodeOutputsByName) ?? '').trim();
        if (!orderId) throw new Error('Enter a checkout order ID.');
        const verifying = node.type === 'verify_payment';
        const encodedId = encodeURIComponent(orderId);
        const endpoint = verifying ? `/api/billing/workflow-orders/${encodedId}/verify` : `/api/billing/orders/${encodedId}`;
        const { data: receipt } = await fetchJsonSafe<BillingReceipt>(endpoint, { method: verifying ? 'POST' : 'GET', signal }, { retries: verifying ? 0 : 2 });
        output.push({ ...item, json: { ...item.json, payment: { ...receipt, status: receipt.paidAt ? 'paid' : 'pending' } } });
      }
      return { main: output };
    }

    case 'manual_trigger': {
      const raw = String(params.samplePayload || '[]');
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return {
            main: parsed.map((entry) => ({
              json:
                typeof entry === 'object' && entry !== null
                  ? (entry as Record<string, unknown>)
                  : { value: entry },
            })),
          };
        }
        if (typeof parsed === 'object' && parsed !== null) {
          return { main: [{ json: parsed as Record<string, unknown> }] };
        }
        return { main: [{ json: { value: parsed } }] };
      } catch {
        return { main: [{ json: { triggeredAt: new Date().toISOString() } }] };
      }
    }

    case 'webhook': {
      if (webhookOverridePayload !== undefined) {
        const arr = Array.isArray(webhookOverridePayload)
          ? webhookOverridePayload
          : [webhookOverridePayload];
        return {
          main: arr.map((entry) => ({
            json:
              typeof entry === 'object' && entry !== null
                ? (entry as Record<string, unknown>)
                : { body: entry },
          })),
        };
      }
      const raw = String(params.testBody || '{}');
      try {
        const parsed = JSON.parse(raw);
        return {
          main: [
            {
              json:
                typeof parsed === 'object' && parsed !== null
                  ? (parsed as Record<string, unknown>)
                  : { body: parsed },
            },
          ],
        };
      } catch {
        return { main: [{ json: { rawBody: raw } }] };
      }
    }

    case 'schedule': {
      return {
        main: [
          {
            json: {
              triggeredAt: new Date().toISOString(),
              interval: `${String(params.intervalValue || 15)} ${String(
                params.intervalUnit || 'minutes'
              )}`,
              cron: String(params.cronExpression || '*/15 * * * *'),
            },
          },
        ],
      };
    }

    // --- AI MODEL NODES ---
    case 'ai_text': {
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const provider = String(params.provider || 'gemini');
      const model = String(params.model || 'gemini-4-hydrogen');
      const outputField = String(params.outputField || 'aiResponse').trim() || 'aiResponse';
      const jsonMode = params.outputFormat === 'json';
      const cred = findCred();
      const outItems: DataItem[] = [];

      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const prompt = String(
          resolveExpression(String(params.prompt || ''), item, i, nodeOutputsByName)
        );
        const systemPrompt = String(
          resolveExpression(String(params.systemPrompt || ''), item, i, nodeOutputsByName)
        );
        const aiRes = await callAiModel({
          provider,
          model,
          prompt,
          systemPrompt,
          jsonMode,
          credential: cred,
        });
        outItems.push({
          json: {
            ...item.json,
            [outputField]: jsonMode && aiRes.parsedJson !== undefined ? aiRes.parsedJson : aiRes.text,
            _aiMeta: { provider: aiRes.provider, model: aiRes.model },
          },
        });
      }
      return { main: outItems };
    }

    case 'ai_classifier': {
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const provider = String(params.provider || 'gemini');
      const model = String(params.model || 'gemini-4-hydrogen');
      const cat0 = String(params.category0 || 'billing');
      const cat1 = String(params.category1 || 'technical');
      const cred = findCred();

      const cat0Items: DataItem[] = [];
      const cat1Items: DataItem[] = [];
      const otherItems: DataItem[] = [];

      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const text = String(
          resolveExpression(String(params.inputText || '{{ $json }}'), item, i, nodeOutputsByName)
        );
        const prompt = `Classify the following input into exactly one label: "${cat0}", "${cat1}", or "other".
Definitions:
- ${cat0}: ${String(params.category0Desc || '')}
- ${cat1}: ${String(params.category1Desc || '')}

Return JSON with keys: {"category": "<label>", "confidence": <0-1 number>, "reason": "<short reason>"}.

Input:
${text}`;

        const aiRes = await callAiModel({
          provider,
          model,
          prompt,
          systemPrompt: 'You are a strict JSON text classifier. Always output valid JSON.',
          jsonMode: true,
          credential: cred,
        });

        let parsed: Record<string, unknown> = {};
        if (aiRes.parsedJson && typeof aiRes.parsedJson === 'object') {
          parsed = aiRes.parsedJson as Record<string, unknown>;
        } else {
          try {
            parsed = JSON.parse(aiRes.text.replace(/^```json\s*|\s*```$/g, ''));
          } catch {
            parsed = { category: 'other', reason: aiRes.text };
          }
        }

        const chosen = String(parsed.category || 'other').toLowerCase();
        const enriched: DataItem = {
          json: {
            ...item.json,
            classification: parsed,
          },
        };

        if (chosen === cat0.toLowerCase()) cat0Items.push(enriched);
        else if (chosen === cat1.toLowerCase()) cat1Items.push(enriched);
        else otherItems.push(enriched);
      }

      return { cat_0: cat0Items, cat_1: cat1Items, other: otherItems };
    }

    case 'ai_extractor': {
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const provider = String(params.provider || 'gemini');
      const model = String(params.model || 'gemini-4-hydrogen');
      const cred = findCred();
      const outItems: DataItem[] = [];

      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const text = String(
          resolveExpression(String(params.inputText || '{{ $json }}'), item, i, nodeOutputsByName)
        );
        const schemaDesc = String(params.schemaDescription || 'Extract key entities as JSON');
        const prompt = `Extract structured JSON fields according to this specification:
${schemaDesc}

Source text:
${text}`;

        const aiRes = await callAiModel({
          provider,
          model,
          prompt,
          systemPrompt: 'Return only a valid JSON object matching the requested fields.',
          jsonMode: true,
          credential: cred,
        });

        let extracted: Record<string, unknown> = {};
        if (aiRes.parsedJson && typeof aiRes.parsedJson === 'object') {
          extracted = aiRes.parsedJson as Record<string, unknown>;
        } else {
          try {
            extracted = JSON.parse(aiRes.text.replace(/^```json\s*|\s*```$/g, ''));
          } catch {
            extracted = { rawExtracted: aiRes.text };
          }
        }

        outItems.push({
          json: {
            ...item.json,
            extracted,
          },
        });
      }
      return { main: outItems };
    }

    // --- THIRD-PARTY PLATFORM INTEGRATIONS ---
    case 'github': {
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const action = String(params.action || 'get_repo');
      const cred = findCred();
      const outItems: DataItem[] = [];

      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const owner = String(resolveExpression(String(params.owner || ''), item, i, nodeOutputsByName));
        const repo = String(resolveExpression(String(params.repo || ''), item, i, nodeOutputsByName));
        const headers: Record<string, string> = { Accept: 'application/vnd.github+json' };
        applyCredentialToHeaders(cred, headers);

        if (action === 'get_repo') {
          const res = await callProxyHttp({
            url: `https://api.github.com/repos/${owner}/${repo}`,
            method: 'GET',
            headers,
            credentialId: cred?.id,
          });
          outItems.push({ json: res.data as Record<string, unknown> });
        } else if (action === 'list_issues') {
          const res = await callProxyHttp({
            url: `https://api.github.com/repos/${owner}/${repo}/issues?per_page=10`,
            method: 'GET',
            headers,
            credentialId: cred?.id,
          });
          const list: unknown[] = Array.isArray(res.data) ? res.data : [res.data];
          list.forEach((entry) => outItems.push({ json: entry as Record<string, unknown> }));
        } else if (action === 'list_prs') {
          const res = await callProxyHttp({
            url: `https://api.github.com/repos/${owner}/${repo}/pulls?per_page=10`,
            method: 'GET',
            headers,
            credentialId: cred?.id,
          });
          const list: unknown[] = Array.isArray(res.data) ? res.data : [res.data];
          list.forEach((entry) => outItems.push({ json: entry as Record<string, unknown> }));
        } else if (action === 'create_issue') {
          if (!cred || (!cred.value && !cred.hasValue)) throw new Error('Creating a GitHub issue requires a GitHub Personal Access Token credential.');
          const title = String(resolveExpression(String(params.title || ''), item, i, nodeOutputsByName));
          const body = String(resolveExpression(String(params.body || ''), item, i, nodeOutputsByName));
          const res = await callProxyHttp({
            url: `https://api.github.com/repos/${owner}/${repo}/issues`,
            method: 'POST',
            headers,
            credentialId: cred.id,
            body: { title, body },
          });
          outItems.push({ json: res.data as Record<string, unknown> });
        }
      }
      return { main: outItems };
    }

    case 'slack': {
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const webhookUrl = String(params.webhookUrl || '').trim();
      const channel = String(params.channel || '#ops-alerts');
      const cred = findCred();
      const outItems: DataItem[] = [];

      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const msg = String(resolveExpression(String(params.message || ''), item, i, nodeOutputsByName));
        if (cred && (cred.value || cred.hasValue)) {
          const slackHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
          if (cred.value) slackHeaders['Authorization'] = `Bearer ${cred.value}`;
          const res = await callProxyHttp({
            url: 'https://slack.com/api/chat.postMessage',
            method: 'POST',
            headers: slackHeaders,
            credentialId: cred.id,
            body: { channel, text: msg },
          });
          outItems.push({ json: { ...item.json, slackResponse: res.data } });
        } else if (webhookUrl) {
          await callProxyHttp({
            url: webhookUrl,
            method: 'POST',
            body: { channel, text: msg },
          });
          outItems.push({
            json: { ...item.json, slackDispatched: true, channel, message: msg },
          });
        } else {
          throw new Error('Provide a Slack Bot Token credential or an Incoming Webhook URL.');
        }
      }
      return { main: outItems };
    }

    case 'discord': {
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const webhookUrl = String(params.webhookUrl || '').trim();
      if (!webhookUrl) {
        throw new Error('Provide a Discord Webhook URL in the node parameters.');
      }
      const username = String(params.username || 'A2U Bot');
      const outItems: DataItem[] = [];

      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const content = String(resolveExpression(String(params.content || ''), item, i, nodeOutputsByName));
        await callProxyHttp({
          url: webhookUrl,
          method: 'POST',
          body: { username, content },
        });
        outItems.push({ json: { ...item.json, discordSent: true, content } });
      }
      return { main: outItems };
    }

    case 'notion': {
      const cred = findCred();
      if (!cred || (!cred.value && !cred.hasValue)) throw new Error('Select a Notion Integration Token credential.');
      const action = String(params.action || 'search');
      const headers: Record<string, string> = {
        'Notion-Version': '2022-06-28',
        'Content-Type': 'application/json',
      };
      if (cred.value) headers['Authorization'] = `Bearer ${cred.value}`;
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const outItems: DataItem[] = [];

      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        if (action === 'query_database') {
          const dbId = String(resolveExpression(String(params.databaseId || ''), item, i, nodeOutputsByName));
          const res = await callProxyHttp({
            url: `https://api.notion.com/v1/databases/${dbId}/query`,
            method: 'POST',
            headers,
            credentialId: cred.id,
            body: {},
          });
          const results = (res.data as { results?: unknown[] })?.results || [res.data];
          results.forEach((r) => outItems.push({ json: r as Record<string, unknown> }));
        } else if (action === 'create_page') {
          const dbId = String(resolveExpression(String(params.databaseId || ''), item, i, nodeOutputsByName));
          const title = String(resolveExpression(String(params.title || 'New Item'), item, i, nodeOutputsByName));
          const res = await callProxyHttp({
            url: 'https://api.notion.com/v1/pages',
            method: 'POST',
            headers,
            credentialId: cred.id,
            body: {
              parent: { database_id: dbId },
              properties: {
                Name: { title: [{ text: { content: title } }] },
              },
            },
          });
          outItems.push({ json: res.data as Record<string, unknown> });
        } else {
          const query = String(resolveExpression(String(params.query || ''), item, i, nodeOutputsByName));
          const res = await callProxyHttp({
            url: 'https://api.notion.com/v1/search',
            method: 'POST',
            headers,
            credentialId: cred.id,
            body: query ? { query } : {},
          });
          const results = (res.data as { results?: unknown[] })?.results || [res.data];
          results.forEach((r) => outItems.push({ json: r as Record<string, unknown> }));
        }
      }
      return { main: outItems };
    }

    case 'airtable': {
      const cred = findCred();
      if (!cred || (!cred.value && !cred.hasValue)) throw new Error('Select an Airtable Personal Access Token credential.');
      const action = String(params.action || 'list_records');
      const baseId = String(params.baseId || '').trim();
      const tableName = encodeURIComponent(String(params.tableName || 'Leads').trim());
      if (!baseId) throw new Error('Airtable Base ID is required.');
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (cred.value) headers['Authorization'] = `Bearer ${cred.value}`;
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const outItems: DataItem[] = [];

      if (action === 'list_records') {
        const res = await callProxyHttp({
          url: `https://api.airtable.com/v0/${baseId}/${tableName}?maxRecords=20`,
          method: 'GET',
          headers,
          credentialId: cred.id,
        });
        const records = (res.data as { records?: unknown[] })?.records || [res.data];
        records.forEach((r) => outItems.push({ json: r as Record<string, unknown> }));
      } else {
        for (let i = 0; i < itemsToProcess.length; i++) {
          const item = itemsToProcess[i];
          const interpolated = String(
            resolveExpression(String(params.fieldsJson || '{}'), item, i, nodeOutputsByName)
          );
          const fields = JSON.parse(interpolated);
          const res = await callProxyHttp({
            url: `https://api.airtable.com/v0/${baseId}/${tableName}`,
            method: 'POST',
            headers,
            credentialId: cred.id,
            body: { fields },
          });
          outItems.push({ json: res.data as Record<string, unknown> });
        }
      }
      return { main: outItems };
    }

    case 'stripe': {
      const cred = findCred();
      if (!cred || (!cred.value && !cred.hasValue)) throw new Error('Select a Stripe Secret Key credential.');
      const action = String(params.action || 'list_customers');
      const limit = Number(params.limit || 10);
      const headers: Record<string, string> = cred.value ? { Authorization: `Bearer ${cred.value}` } : {};
      const endpointMap: Record<string, string> = {
        list_customers: `https://api.stripe.com/v1/customers?limit=${limit}`,
        list_payment_intents: `https://api.stripe.com/v1/payment_intents?limit=${limit}`,
        list_invoices: `https://api.stripe.com/v1/invoices?limit=${limit}`,
      };
      const url = endpointMap[action] || endpointMap.list_customers;
      const res = await callProxyHttp({ url, method: 'GET', headers, credentialId: cred.id });
      const rows = (res.data as { data?: unknown[] })?.data || [res.data];
      return {
        main: rows.map((r) => ({ json: r as Record<string, unknown> })),
      };
    }

    case 'hubspot': {
      const cred = findCred();
      if (!cred || (!cred.value && !cred.hasValue)) throw new Error('Select a HubSpot Private App Token credential.');
      const action = String(params.action || 'list_contacts');
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (cred.value) headers['Authorization'] = `Bearer ${cred.value}`;
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const outItems: DataItem[] = [];

      if (action === 'create_contact') {
        for (let i = 0; i < itemsToProcess.length; i++) {
          const item = itemsToProcess[i];
          const email = String(resolveExpression(String(params.email || ''), item, i, nodeOutputsByName));
          const firstname = String(resolveExpression(String(params.firstName || ''), item, i, nodeOutputsByName));
          const res = await callProxyHttp({
            url: 'https://api.hubapi.com/crm/v3/objects/contacts',
            method: 'POST',
            headers,
            credentialId: cred.id,
            body: { properties: { email, firstname } },
          });
          outItems.push({ json: res.data as Record<string, unknown> });
        }
      } else {
        const objType = action === 'list_deals' ? 'deals' : 'contacts';
        const res = await callProxyHttp({
          url: `https://api.hubapi.com/crm/v3/objects/${objType}?limit=10`,
          method: 'GET',
          headers,
          credentialId: cred.id,
        });
        const results = (res.data as { results?: unknown[] })?.results || [res.data];
        results.forEach((r) => outItems.push({ json: r as Record<string, unknown> }));
      }
      return { main: outItems };
    }

    case 'linear': {
      const cred = findCred();
      if (!cred || (!cred.value && !cred.hasValue)) throw new Error('Select a Linear API Key credential.');
      const action = String(params.action || 'list_issues');
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (cred.value) headers['Authorization'] = cred.value;
      if (action === 'create_issue') {
        const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
        const outItems: DataItem[] = [];
        for (let i = 0; i < itemsToProcess.length; i++) {
          const item = itemsToProcess[i];
          const title = String(resolveExpression(String(params.title || 'New Issue'), item, i, nodeOutputsByName));
          const description = String(resolveExpression(String(params.description || ''), item, i, nodeOutputsByName));
          const teamId = String(params.teamId || '');
          const res = await callProxyHttp({
            url: 'https://api.linear.app/graphql',
            method: 'POST',
            headers,
            credentialId: cred.id,
            body: {
              query: `mutation IssueCreate($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier title url } } }`,
              variables: { input: { teamId, title, description } },
            },
          });
          outItems.push({ json: res.data as Record<string, unknown> });
        }
        return { main: outItems };
      } else {
        const res = await callProxyHttp({
          url: 'https://api.linear.app/graphql',
          method: 'POST',
          headers,
          credentialId: cred.id,
          body: {
            query: `query { issues(first: 10) { nodes { id identifier title priorityLabel state { name } url } } }`,
          },
        });
        const nodes =
          (res.data as { data?: { issues?: { nodes?: unknown[] } } })?.data?.issues?.nodes || [
            res.data,
          ];
        return { main: nodes.map((n) => ({ json: n as Record<string, unknown> })) };
      }
    }

    case 'telegram': {
      const cred = findCred();
      if (!cred || (!cred.value && !cred.hasValue)) throw new Error('Select a Telegram Bot Token credential.');
      const action = String(params.action || 'send_message');
      const token = (cred.value || '').trim();
      const botSegment = token || '__BOT_TOKEN__';
      const telegramHeaders: Record<string, string> = token ? {} : { '__A2U_TELEGRAM_BOT__': '1' };

      if (action === 'get_updates') {
        const res = await callProxyHttp({
          url: `https://api.telegram.org/bot${botSegment}/getUpdates`,
          method: 'GET',
          headers: telegramHeaders,
          credentialId: cred.id,
        });
        const updates = (res.data as { result?: unknown[] })?.result || [res.data];
        return { main: updates.map((u) => ({ json: u as Record<string, unknown> })) };
      }

      const targetMode = String(
        params.targetMode || (String(params.chatId || '').trim() ? 'specific_chat' : 'bot_dm_latest')
      );
      const parseMode = String(params.parseMode || 'plain');
      const disableNotification = Boolean(params.silent);

      let targetChatIds: string[] = [];

      if (targetMode === 'bot_dm_latest' || targetMode === 'bot_dm_all') {
        const updatesRes = await callProxyHttp({
          url: `https://api.telegram.org/bot${botSegment}/getUpdates`,
          method: 'GET',
          headers: telegramHeaders,
          credentialId: cred.id,
        });
        const updates = ((updatesRes.data as { result?: Record<string, unknown>[] })?.result || []);
        const privateChats: { id: string; date: number }[] = [];
        const seen = new Set<string>();

        for (let idx = updates.length - 1; idx >= 0; idx--) {
          const upd = updates[idx] as {
            message?: { chat?: { id?: number | string; type?: string }; date?: number };
            edited_message?: { chat?: { id?: number | string; type?: string }; date?: number };
            callback_query?: { message?: { chat?: { id?: number | string; type?: string }; date?: number } };
          };
          const msg = upd.message || upd.edited_message || upd.callback_query?.message;
          if (msg?.chat?.type === 'private' && msg.chat.id !== undefined) {
            const cid = String(msg.chat.id);
            if (!seen.has(cid)) {
              seen.add(cid);
              privateChats.push({ id: cid, date: Number(msg.date || 0) });
            }
          }
        }

        if (privateChats.length === 0) {
          throw new Error(
            'No private Bot DM chats found yet. Open your bot in Telegram and send /start first, or specify a Chat ID.'
          );
        }

        targetChatIds =
          targetMode === 'bot_dm_latest' ? [privateChats[0].id] : privateChats.map((c) => c.id);
      } else {
        const chatId = String(params.chatId || '').trim();
        if (!chatId) throw new Error('Telegram Chat ID is required.');
        targetChatIds = [chatId];
      }

      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const outItems: DataItem[] = [];
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const text = String(resolveExpression(String(params.text || ''), item, i, nodeOutputsByName));
        for (const cid of targetChatIds) {
          const bodyPayload: Record<string, unknown> = {
            chat_id: cid,
            text,
            ...(disableNotification ? { disable_notification: true } : {}),
            ...(parseMode === 'Markdown' || parseMode === 'HTML' ? { parse_mode: parseMode } : {}),
          };
          const res = await callProxyHttp({
            url: `https://api.telegram.org/bot${botSegment}/sendMessage`,
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...telegramHeaders },
            credentialId: cred.id,
            body: bodyPayload,
          });
          outItems.push({ json: res.data as Record<string, unknown> });
        }
      }
      return { main: outItems };
    }

    case 'sendgrid': {
      const cred = findCred();
      if (!cred || (!cred.value && !cred.hasValue)) throw new Error('Select a SendGrid API Key credential.');
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const outItems: DataItem[] = [];
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const fromEmail = String(resolveExpression(String(params.fromEmail || ''), item, i, nodeOutputsByName));
        const toEmail = String(resolveExpression(String(params.toEmail || ''), item, i, nodeOutputsByName));
        const subject = String(resolveExpression(String(params.subject || ''), item, i, nodeOutputsByName));
        const bodyText = String(resolveExpression(String(params.bodyText || ''), item, i, nodeOutputsByName));
        const sgHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
        if (cred.value) sgHeaders['Authorization'] = `Bearer ${cred.value}`;
        await callProxyHttp({
          url: 'https://api.sendgrid.com/v3/mail/send',
          method: 'POST',
          headers: sgHeaders,
          credentialId: cred.id,
          body: {
            personalizations: [{ to: [{ email: toEmail }] }],
            from: { email: fromEmail },
            subject,
            content: [{ type: 'text/plain', value: bodyText }],
          },
        });
        outItems.push({ json: { ...item.json, emailDispatched: true, toEmail, subject } });
      }
      return { main: outItems };
    }

    case 'google_sheets': {
      const cred = findCred();
      if (!cred || (!cred.value && !cred.hasValue)) throw new Error('Select a Google OAuth Bearer Token credential.');
      const spreadsheetId = String(params.spreadsheetId || '').trim();
      const range = encodeURIComponent(String(params.range || 'Sheet1!A1:E20'));
      if (!spreadsheetId) throw new Error('Spreadsheet ID is required.');
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (cred.value) headers['Authorization'] = `Bearer ${cred.value}`;
      if (params.action === 'append_rows') {
        const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
        const outItems: DataItem[] = [];
        for (let i = 0; i < itemsToProcess.length; i++) {
          const item = itemsToProcess[i];
          const values = JSON.parse(
            String(resolveExpression(String(params.valuesJson || '[[]]'), item, i, nodeOutputsByName))
          );
          const res = await callProxyHttp({
            url: `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}:append?valueInputOption=USER_ENTERED`,
            method: 'POST',
            headers,
            credentialId: cred.id,
            body: { values },
          });
          outItems.push({ json: res.data as Record<string, unknown> });
        }
        return { main: outItems };
      } else {
        const res = await callProxyHttp({
          url: `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}`,
          method: 'GET',
          headers,
          credentialId: cred.id,
        });
        return { main: [{ json: res.data as Record<string, unknown> }] };
      }
    }

    case 'shopify': {
      const cred = findCred();
      if (!cred || (!cred.value && !cred.hasValue)) throw new Error('Select a Shopify Admin Access Token credential.');
      const storeDomain = String(params.storeDomain || '').trim();
      if (!storeDomain) throw new Error('Shopify store domain is required.');
      const limit = Number(params.limit || 10);
      const resource = params.action === 'list_products' ? 'products' : 'orders';
      const shopifyHeaders: Record<string, string> = {};
      if (cred.value) shopifyHeaders['X-Shopify-Access-Token'] = cred.value;
      const res = await callProxyHttp({
        url: `https://${storeDomain}/admin/api/2024-10/${resource}.json?limit=${limit}`,
        method: 'GET',
        headers: shopifyHeaders,
        credentialId: cred.id,
      });
      const arr = (res.data as Record<string, unknown[]>)?.[resource] || [res.data];
      return { main: arr.map((entry) => ({ json: entry as Record<string, unknown> })) };
    }

    case 'whatsapp': {
      const cred = findCred();
      if (!cred || (!cred.value && !cred.hasValue)) throw new Error('Select a WhatsApp Cloud API Bearer Token credential.');
      const phoneNumberId = String(params.phoneNumberId || '').trim();
      if (!phoneNumberId) throw new Error('WhatsApp Phone Number ID is required.');
      const action = String(params.action || 'send_text');
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const outItems: DataItem[] = [];
      const waHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
      if (cred.value) waHeaders['Authorization'] = `Bearer ${cred.value}`;

      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const to = String(resolveExpression(String(params.toPhone || ''), item, i, nodeOutputsByName)).trim();
        if (!to) throw new Error('Recipient WhatsApp phone number is required.');
        const payload =
          action === 'send_template'
            ? {
                messaging_product: 'whatsapp',
                to,
                type: 'template',
                template: {
                  name: String(resolveExpression(String(params.templateName || 'hello_world'), item, i, nodeOutputsByName)),
                  language: { code: String(params.languageCode || 'en_US') },
                },
              }
            : {
                messaging_product: 'whatsapp',
                to,
                type: 'text',
                text: {
                  body: String(resolveExpression(String(params.bodyText || ''), item, i, nodeOutputsByName)),
                },
              };
        const res = await callProxyHttp({
          url: `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`,
          method: 'POST',
          headers: waHeaders,
          credentialId: cred.id,
          body: payload,
        });
        outItems.push({ json: { ...item.json, whatsappResponse: res.data } });
      }
      return { main: outItems };
    }

    case 'microsoft_teams': {
      const webhookUrl = String(params.webhookUrl || '').trim();
      if (!webhookUrl) throw new Error('Microsoft Teams Webhook URL is required.');
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const outItems: DataItem[] = [];
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const title = String(resolveExpression(String(params.title || 'A2U Notification'), item, i, nodeOutputsByName));
        const text = String(resolveExpression(String(params.message || ''), item, i, nodeOutputsByName));
        const themeColor = String(params.themeColor || '2563EB').replace('#', '');
        await callProxyHttp({
          url: webhookUrl,
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: {
            '@type': 'MessageCard',
            '@context': 'http://schema.org/extensions',
            themeColor,
            summary: title,
            title,
            text,
          },
        });
        outItems.push({ json: { ...item.json, teamsSent: true, title, message: text } });
      }
      return { main: outItems };
    }

    case 'resend': {
      const cred = findCred();
      if (!cred || (!cred.value && !cred.hasValue)) throw new Error('Select a Resend API Key credential.');
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const outItems: DataItem[] = [];
      const resendHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
      if (cred.value) resendHeaders['Authorization'] = `Bearer ${cred.value}`;
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const from = String(resolveExpression(String(params.fromEmail || ''), item, i, nodeOutputsByName)).trim();
        const to = String(resolveExpression(String(params.toEmail || ''), item, i, nodeOutputsByName)).trim();
        const subject = String(resolveExpression(String(params.subject || ''), item, i, nodeOutputsByName));
        const html = String(resolveExpression(String(params.htmlBody || ''), item, i, nodeOutputsByName));
        if (!from || !to) throw new Error('Resend requires both From and To email addresses.');
        const res = await callProxyHttp({
          url: 'https://api.resend.com/emails',
          method: 'POST',
          headers: resendHeaders,
          credentialId: cred.id,
          body: { from, to: [to], subject, html },
        });
        outItems.push({ json: { ...item.json, resendResult: res.data, to, subject } });
      }
      return { main: outItems };
    }

    case 'twilio': {
      const cred = findCred();
      if (!cred || (!cred.value && !cred.hasValue)) throw new Error('Select a Twilio Basic Auth credential (Account SID + Auth Token).');
      const accountSid = String(params.accountSid || cred.username || '').trim();
      if (!accountSid) throw new Error('Twilio Account SID is required (either in node or credential username).');
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const outItems: DataItem[] = [];
      const headers: Record<string, string> = {
        'Content-Type': 'application/x-www-form-urlencoded',
      };
      if (cred.value) {
        headers['Authorization'] = `Basic ${btoa(`${cred.username || accountSid}:${cred.value}`)}`;
      }
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const from = String(resolveExpression(String(params.fromPhone || ''), item, i, nodeOutputsByName)).trim();
        const to = String(resolveExpression(String(params.toPhone || ''), item, i, nodeOutputsByName)).trim();
        const body = String(resolveExpression(String(params.body || ''), item, i, nodeOutputsByName));
        if (!from || !to) throw new Error('Twilio From and To phone numbers are required.');
        const formBody = new URLSearchParams({ From: from, To: to, Body: body }).toString();
        const res = await callProxyHttp({
          url: `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
          method: 'POST',
          headers,
          credentialId: cred.id,
          body: formBody,
        });
        outItems.push({ json: res.data as Record<string, unknown> });
      }
      return { main: outItems };
    }

    case 'gitlab': {
      const cred = findCred();
      const action = String(params.action || 'get_project');
      const baseUrl = String(params.baseUrl || 'https://gitlab.com').replace(/\/+$/, '');
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const outItems: DataItem[] = [];
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (cred && cred.value) {
        if (cred.type === 'api_key_header') {
          headers[cred.headerName || 'PRIVATE-TOKEN'] = cred.value;
        } else {
          headers['Authorization'] = `Bearer ${cred.value}`;
        }
      }

      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const projectPath = String(
          resolveExpression(String(params.projectPath || ''), item, i, nodeOutputsByName)
        ).trim();
        if (!projectPath) throw new Error('GitLab Project Path (e.g. group/repo) or ID is required.');
        const encodedProject = encodeURIComponent(projectPath);

        if (action === 'get_project') {
          const res = await callProxyHttp({
            url: `${baseUrl}/api/v4/projects/${encodedProject}`,
            method: 'GET',
            headers,
            credentialId: cred?.id,
          });
          outItems.push({ json: res.data as Record<string, unknown> });
        } else if (action === 'list_issues') {
          const res = await callProxyHttp({
            url: `${baseUrl}/api/v4/projects/${encodedProject}/issues?per_page=10`,
            method: 'GET',
            headers,
            credentialId: cred?.id,
          });
          const list = Array.isArray(res.data) ? res.data : [res.data];
          list.forEach((entry) => outItems.push({ json: entry as Record<string, unknown> }));
        } else if (action === 'list_mrs') {
          const res = await callProxyHttp({
            url: `${baseUrl}/api/v4/projects/${encodedProject}/merge_requests?per_page=10`,
            method: 'GET',
            headers,
            credentialId: cred?.id,
          });
          const list = Array.isArray(res.data) ? res.data : [res.data];
          list.forEach((entry) => outItems.push({ json: entry as Record<string, unknown> }));
        } else if (action === 'create_issue') {
          if (!cred || (!cred.value && !cred.hasValue)) throw new Error('Creating a GitLab issue requires a GitLab Access Token credential.');
          const title = String(resolveExpression(String(params.title || ''), item, i, nodeOutputsByName));
          const description = String(resolveExpression(String(params.description || ''), item, i, nodeOutputsByName));
          const res = await callProxyHttp({
            url: `${baseUrl}/api/v4/projects/${encodedProject}/issues`,
            method: 'POST',
            headers,
            credentialId: cred.id,
            body: { title, description },
          });
          outItems.push({ json: res.data as Record<string, unknown> });
        }
      }
      return { main: outItems };
    }

    case 'jira': {
      const cred = findCred();
      if (!cred || (!cred.value && !cred.hasValue)) throw new Error('Select a Jira Cloud Basic Auth credential (Email + API Token).');
      const domain = String(params.domain || '').replace(/^https?:\/\//i, '').replace(/\/+$/, '').trim();
      if (!domain) throw new Error('Jira Cloud domain (e.g. team.atlassian.net) is required.');
      const action = String(params.action || 'search_issues');
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      };
      applyCredentialToHeaders(cred, headers);
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const outItems: DataItem[] = [];

      if (action === 'search_issues') {
        const jql = encodeURIComponent(String(params.jql || 'ORDER BY updated DESC'));
        const res = await callProxyHttp({
          url: `https://${domain}/rest/api/3/search/jql?jql=${jql}&maxResults=15`,
          method: 'GET',
          headers,
          credentialId: cred.id,
        });
        const issues = (res.data as { issues?: unknown[] })?.issues || [res.data];
        issues.forEach((iss) => outItems.push({ json: iss as Record<string, unknown> }));
      } else {
        const projectKey = String(params.projectKey || 'OPS').trim();
        const issueType = String(params.issueType || 'Task').trim();
        for (let i = 0; i < itemsToProcess.length; i++) {
          const item = itemsToProcess[i];
          const summary = String(resolveExpression(String(params.summary || 'Workflow Task'), item, i, nodeOutputsByName));
          const descriptionText = String(resolveExpression(String(params.description || ''), item, i, nodeOutputsByName));
          const res = await callProxyHttp({
            url: `https://${domain}/rest/api/3/issue`,
            method: 'POST',
            headers,
            credentialId: cred.id,
            body: {
              fields: {
                project: { key: projectKey },
                summary,
                issuetype: { name: issueType },
                description: {
                  type: 'doc',
                  version: 1,
                  content: [
                    {
                      type: 'paragraph',
                      content: [{ type: 'text', text: descriptionText || summary }],
                    },
                  ],
                },
              },
            },
          });
          outItems.push({ json: res.data as Record<string, unknown> });
        }
      }
      return { main: outItems };
    }

    case 'asana': {
      const cred = findCred();
      if (!cred || (!cred.value && !cred.hasValue)) throw new Error('Select an Asana Personal Access Token credential.');
      const action = String(params.action || 'list_tasks');
      const projectId = String(params.projectId || '').trim();
      if (!projectId) throw new Error('Asana Project ID is required.');
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (cred.value) headers['Authorization'] = `Bearer ${cred.value}`;
      if (action === 'list_tasks') {
        const res = await callProxyHttp({
          url: `https://app.asana.com/api/1.0/projects/${encodeURIComponent(projectId)}/tasks?limit=20&opt_fields=name,completed,due_on,assignee.name`,
          method: 'GET',
          headers,
          credentialId: cred.id,
        });
        const list = (res.data as { data?: unknown[] })?.data || [res.data];
        return { main: list.map((t) => ({ json: t as Record<string, unknown> })) };
      } else {
        const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
        const outItems: DataItem[] = [];
        for (let i = 0; i < itemsToProcess.length; i++) {
          const item = itemsToProcess[i];
          const name = String(resolveExpression(String(params.name || 'New Task'), item, i, nodeOutputsByName));
          const notes = String(resolveExpression(String(params.notes || ''), item, i, nodeOutputsByName));
          const res = await callProxyHttp({
            url: 'https://app.asana.com/api/1.0/tasks',
            method: 'POST',
            headers,
            credentialId: cred.id,
            body: { data: { projects: [projectId], name, notes } },
          });
          outItems.push({ json: ((res.data as { data?: unknown })?.data || res.data) as Record<string, unknown> });
        }
        return { main: outItems };
      }
    }

    case 'trello': {
      const cred = findCred();
      if (!cred || (!cred.value && !cred.hasValue)) throw new Error('Select a Trello credential (API Key as Username + Token as Secret).');
      let apiKey = String(cred.username || '').trim();
      let token = String(cred.value || '').trim();
      if (!apiKey && token.includes(':')) {
        const [k, t] = token.split(':');
        apiKey = k.trim();
        token = t.trim();
      }
      const useServerQuery = !token;
      if (!useServerQuery && (!apiKey || !token)) {
        throw new Error('Trello requires both API Key (Username) and API Token (Secret Value).');
      }
      const action = String(params.action || 'list_cards');
      const listId = String(params.listId || '').trim();
      if (!listId) throw new Error('Trello List ID is required.');
      const authQuery = useServerQuery ? '' : `key=${encodeURIComponent(apiKey)}&token=${encodeURIComponent(token)}`;

      if (action === 'list_cards') {
        const res = await callProxyHttp({
          url: `https://api.trello.com/1/lists/${encodeURIComponent(listId)}/cards${authQuery ? `?${authQuery}` : ''}`,
          method: 'GET',
          credentialId: cred.id,
          credentialQueryParam: useServerQuery ? 'trello' : undefined,
        });
        const cards = Array.isArray(res.data) ? res.data : [res.data];
        return { main: cards.map((c) => ({ json: c as Record<string, unknown> })) };
      } else {
        const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
        const outItems: DataItem[] = [];
        for (let i = 0; i < itemsToProcess.length; i++) {
          const item = itemsToProcess[i];
          const name = String(resolveExpression(String(params.name || 'New Card'), item, i, nodeOutputsByName));
          const desc = String(resolveExpression(String(params.desc || ''), item, i, nodeOutputsByName));
          const res = await callProxyHttp({
            url: `https://api.trello.com/1/cards${authQuery ? `?${authQuery}` : ''}`,
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentialId: cred.id,
            credentialQueryParam: useServerQuery ? 'trello' : undefined,
            body: { idList: listId, name, desc },
          });
          outItems.push({ json: res.data as Record<string, unknown> });
        }
        return { main: outItems };
      }
    }

    case 'zendesk': {
      const cred = findCred();
      if (!cred || (!cred.value && !cred.hasValue)) throw new Error('Select a Zendesk credential (email/token Basic Auth or Bearer token).');
      const subdomain = String(params.subdomain || '').trim();
      if (!subdomain) throw new Error('Zendesk subdomain is required.');
      const action = String(params.action || 'list_tickets');
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      applyCredentialToHeaders(cred, headers);

      if (action === 'list_tickets') {
        const res = await callProxyHttp({
          url: `https://${encodeURIComponent(subdomain)}.zendesk.com/api/v2/tickets.json?per_page=15`,
          method: 'GET',
          headers,
          credentialId: cred.id,
        });
        const tickets = (res.data as { tickets?: unknown[] })?.tickets || [res.data];
        return { main: tickets.map((t) => ({ json: t as Record<string, unknown> })) };
      } else {
        const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
        const outItems: DataItem[] = [];
        for (let i = 0; i < itemsToProcess.length; i++) {
          const item = itemsToProcess[i];
          const subject = String(resolveExpression(String(params.subject || 'Support Request'), item, i, nodeOutputsByName));
          const bodyText = String(resolveExpression(String(params.comment || ''), item, i, nodeOutputsByName));
          const priority = String(params.priority || 'normal');
          const res = await callProxyHttp({
            url: `https://${encodeURIComponent(subdomain)}.zendesk.com/api/v2/tickets.json`,
            method: 'POST',
            headers,
            credentialId: cred.id,
            body: {
              ticket: {
                subject,
                priority,
                comment: { body: bodyText || subject },
              },
            },
          });
          outItems.push({ json: res.data as Record<string, unknown> });
        }
        return { main: outItems };
      }
    }

    case 'bluesky': {
      const cred = findCred();
      const action = String(params.action || 'create_post');
      const rawPds = String(params.pdsUrl || 'https://bsky.social').trim() || 'https://bsky.social';
      let pdsUrl: string;
      try {
        const parsed = new URL(rawPds);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          throw new Error('Bluesky PDS URL must use http:// or https://.');
        }
        pdsUrl = parsed.origin + parsed.pathname.replace(/\/+$/, '');
      } catch (err) {
        throw new Error(err instanceof Error ? err.message : 'Invalid Bluesky PDS URL.');
      }

      const resolveBlueskyAuth = async (): Promise<{
        accessJwt?: string;
        did?: string;
        handle?: string;
        useCredProxy?: boolean;
      }> => {
        if (!cred || (!cred.value && !cred.hasValue)) {
          if (action === 'create_post') {
            throw new Error('Select a Bluesky credential (Basic Auth handle + App Password or Bearer accessJwt).');
          }
          return {};
        }
        if (cred.type === 'bearer_token') {
          let did = String(params.handle || cred.username || '').trim();
          if (action === 'create_post' && !did.startsWith('did:')) {
            const headers: Record<string, string> = {};
            applyCredentialToHeaders(cred, headers);
            const sess = await callProxyHttp({
              url: `${pdsUrl}/xrpc/com.atproto.server.getSession`,
              method: 'GET',
              headers,
              credentialId: cred.value ? undefined : cred.id,
            });
            const sData = sess.data as { did?: string; handle?: string };
            did = sData?.did || did;
          }
          return { accessJwt: cred.value || undefined, did, handle: String(cred.username || params.handle || '').trim(), useCredProxy: !cred.value };
        }
        const identifier = String(cred.username || params.handle || '').trim();
        if (!identifier) {
          throw new Error('Bluesky handle is required in the credential Username or node Handle field.');
        }
        const sessionBody = cred.value ? { identifier, password: cred.value } : { identifier };
        const sessionRes = await callProxyHttp({
          url: `${pdsUrl}/xrpc/com.atproto.server.createSession`,
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentialId: cred.value ? undefined : cred.id,
          credentialQueryParam: cred.value ? undefined : 'bluesky_session',
          body: sessionBody,
        });
        const sessionData = sessionRes.data as { accessJwt?: string; did?: string; handle?: string };
        if (!sessionData?.accessJwt) {
          throw new Error('Bluesky session creation did not return an access token.');
        }
        return { accessJwt: sessionData.accessJwt, did: sessionData.did, handle: sessionData.handle };
      };

      const auth = await resolveBlueskyAuth();
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const outItems: DataItem[] = [];

      if (action === 'get_profile' || action === 'get_author_feed') {
        const publicOrAuthedBase =
          !auth.accessJwt && !auth.useCredProxy && pdsUrl === 'https://bsky.social'
            ? 'https://public.api.bsky.app'
            : pdsUrl;
        const headers: Record<string, string> = {};
        if (auth.accessJwt) headers['Authorization'] = `Bearer ${auth.accessJwt}`;
        const limit = Math.max(1, Math.min(100, Number(params.limit || 10)));
        for (let i = 0; i < itemsToProcess.length; i++) {
          const item = itemsToProcess[i];
          const actor = String(
            resolveExpression(String(params.handle || auth.handle || auth.did || ''), item, i, nodeOutputsByName)
          ).trim();
          if (!actor) throw new Error('Bluesky Actor Handle or DID is required.');
          const endpoint =
            action === 'get_profile'
              ? `${publicOrAuthedBase}/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(actor)}`
              : `${publicOrAuthedBase}/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(actor)}&limit=${limit}`;
          const res = await callProxyHttp({
            url: endpoint,
            method: 'GET',
            headers,
            credentialId: auth.useCredProxy ? cred?.id : undefined,
          });
          if (action === 'get_author_feed') {
            const feed = (res.data as { feed?: unknown[] })?.feed || [res.data];
            feed.forEach((entry) => outItems.push({ json: entry as Record<string, unknown> }));
          } else {
            outItems.push({ json: res.data as Record<string, unknown> });
          }
        }
        return { main: outItems };
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (auth.accessJwt) headers['Authorization'] = `Bearer ${auth.accessJwt}`;
      const langs = String(params.langs || 'en')
        .split(',')
        .map((l) => l.trim())
        .filter(Boolean);

      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const text = String(resolveExpression(String(params.text || ''), item, i, nodeOutputsByName)).trim();
        if (!text) throw new Error('Bluesky Post Text cannot be empty.');
        const repo = String(
          auth.did || resolveExpression(String(params.handle || cred?.username || ''), item, i, nodeOutputsByName)
        ).trim();
        if (!repo) throw new Error('Bluesky repo DID or handle is required to publish a post.');
        const linkUrl = String(resolveExpression(String(params.linkUrl || ''), item, i, nodeOutputsByName)).trim();
        const record: Record<string, unknown> = {
          $type: 'app.bsky.feed.post',
          text,
          createdAt: new Date().toISOString(),
          ...(langs.length > 0 ? { langs } : {}),
        };
        if (linkUrl) {
          const parsedLink = new URL(linkUrl);
          if (parsedLink.protocol !== 'https:' && parsedLink.protocol !== 'http:') {
            throw new Error('Bluesky Link Card URL must use http:// or https://.');
          }
          record.embed = {
            $type: 'app.bsky.embed.external',
            external: {
              uri: parsedLink.toString(),
              title: parsedLink.hostname,
              description: text.slice(0, 140),
            },
          };
        }
        const res = await callProxyHttp({
          url: `${pdsUrl}/xrpc/com.atproto.repo.createRecord`,
          method: 'POST',
          headers,
          credentialId: auth.useCredProxy ? cred?.id : undefined,
          body: {
            repo,
            collection: 'app.bsky.feed.post',
            record,
          },
        });
        outItems.push({ json: { ...(res.data as Record<string, unknown>), text, repo } });
      }
      return { main: outItems };
    }

    case 'youtube': {
      const cred = findCred();
      if (!cred || (!cred.value && !cred.hasValue)) {
        throw new Error('Select a YouTube Data API v3 credential (OAuth Bearer token or API Key header).');
      }
      const action = String(params.action || 'list_channel');
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      applyCredentialToHeaders(cred, headers);
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const outItems: DataItem[] = [];

      if (action === 'list_channel') {
        const channelId = String(resolveExpression(String(params.channelId || ''), itemsToProcess[0], 0, nodeOutputsByName)).trim();
        const filterParam = channelId ? `id=${encodeURIComponent(channelId)}` : 'mine=true';
        const res = await callProxyHttp({
          url: `https://www.googleapis.com/youtube/v3/channels?part=snippet,contentDetails,statistics&${filterParam}`,
          method: 'GET',
          headers,
          credentialId: cred.id,
        });
        const list = (res.data as { items?: unknown[] })?.items || [res.data];
        list.forEach((entry) => outItems.push({ json: entry as Record<string, unknown> }));
        return { main: outItems };
      }

      if (action === 'list_videos') {
        const channelId = String(resolveExpression(String(params.channelId || ''), itemsToProcess[0], 0, nodeOutputsByName)).trim();
        const query = String(resolveExpression(String(params.query || ''), itemsToProcess[0], 0, nodeOutputsByName)).trim();
        const maxResults = Math.max(1, Math.min(50, Number(params.maxResults || 10)));
        const qp = new URLSearchParams({
          part: 'snippet',
          type: 'video',
          order: 'date',
          maxResults: String(maxResults),
        });
        if (channelId) qp.set('channelId', channelId);
        if (query) qp.set('q', query);
        const res = await callProxyHttp({
          url: `https://www.googleapis.com/youtube/v3/search?${qp.toString()}`,
          method: 'GET',
          headers,
          credentialId: cred.id,
        });
        const list = (res.data as { items?: unknown[] })?.items || [res.data];
        list.forEach((entry) => outItems.push({ json: entry as Record<string, unknown> }));
        return { main: outItems };
      }

      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const videoId = String(resolveExpression(String(params.videoId || ''), item, i, nodeOutputsByName)).trim();
        if (!videoId) throw new Error('YouTube Video ID is required.');
        if (action === 'post_comment') {
          const commentText = String(resolveExpression(String(params.commentText || ''), item, i, nodeOutputsByName)).trim();
          if (!commentText) throw new Error('YouTube Comment Text cannot be empty.');
          const res = await callProxyHttp({
            url: 'https://www.googleapis.com/youtube/v3/commentThreads?part=snippet',
            method: 'POST',
            headers,
            credentialId: cred.id,
            body: {
              snippet: {
                videoId,
                topLevelComment: { snippet: { textOriginal: commentText } },
              },
            },
          });
          outItems.push({ json: res.data as Record<string, unknown> });
        } else {
          const title = String(resolveExpression(String(params.title || ''), item, i, nodeOutputsByName)).trim();
          const description = String(resolveExpression(String(params.description || ''), item, i, nodeOutputsByName));
          const privacyStatus = String(params.privacyStatus || 'public');
          if (!title) throw new Error('YouTube Video Title is required for updating video metadata.');
          const res = await callProxyHttp({
            url: 'https://www.googleapis.com/youtube/v3/videos?part=snippet,status',
            method: 'PUT',
            headers,
            credentialId: cred.id,
            body: {
              id: videoId,
              snippet: { title, description, categoryId: '22' },
              status: { privacyStatus },
            },
          });
          outItems.push({ json: res.data as Record<string, unknown> });
        }
      }
      return { main: outItems };
    }

    case 'instagram': {
      const cred = findCred();
      if (!cred || (!cred.value && !cred.hasValue)) {
        throw new Error('Select an Instagram Graph API Bearer Token credential.');
      }
      const action = String(params.action || 'list_media');
      if (!['list_media', 'get_account', 'publish_media'].includes(action)) throw new Error('Unsupported Instagram action.');
      const igUserId = String(resolveExpression(String(params.igUserId || ''), inputItems[0] || { json: {} }, 0, nodeOutputsByName)).trim();
      if (!igUserId) throw new Error('Instagram Graph User ID is required.');
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      applyCredentialToHeaders(cred, headers);
      const base = `https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}`;

      if (action === 'get_account') {
        const res = await callProxyHttp({
          url: `${base}?fields=id,username,name,profile_picture_url,followers_count,follows_count,media_count`,
          method: 'GET',
          headers,
          credentialId: cred.id,
        });
        return { main: [{ json: res.data as Record<string, unknown> }] };
      }

      if (action === 'list_media') {
        const limit = Math.max(1, Math.min(50, Number(params.limit || 10)));
        const res = await callProxyHttp({
          url: `${base}/media?fields=id,caption,media_type,media_url,permalink,timestamp&limit=${limit}`,
          method: 'GET',
          headers,
          credentialId: cred.id,
        });
        const list = (res.data as { data?: unknown[] })?.data || [res.data];
        return { main: list.map((m) => ({ json: m as Record<string, unknown> })) };
      }

      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const outItems: DataItem[] = [];
      const mediaType = String(params.mediaType || 'IMAGE');
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const mediaUrl = String(resolveExpression(String(params.mediaUrl || ''), item, i, nodeOutputsByName)).trim();
        const caption = String(resolveExpression(String(params.caption || ''), item, i, nodeOutputsByName));
        if (!mediaUrl) throw new Error('Instagram Public HTTPS Media URL is required.');
        const parsedMediaUrl = new URL(mediaUrl);
        if (parsedMediaUrl.protocol !== 'https:' || parsedMediaUrl.username || parsedMediaUrl.password) {
          throw new Error('Instagram Media URL must use HTTPS without embedded credentials.');
        }
        const containerBody: Record<string, unknown> =
          mediaType === 'REELS'
            ? { media_type: 'REELS', video_url: parsedMediaUrl.toString() }
            : { image_url: parsedMediaUrl.toString() };
        if (caption) containerBody.caption = caption;

        const containerRes = await callProxyHttp({
          url: `${base}/media`,
          method: 'POST',
          headers,
          credentialId: cred.id,
          body: containerBody,
        });
        const creationId = (containerRes.data as { id?: string })?.id;
        if (!creationId) throw new Error('Instagram container creation did not return a creation ID.');

        const publishRes = await callProxyHttp({
          url: `${base}/media_publish`,
          method: 'POST',
          headers,
          credentialId: cred.id,
          body: { creation_id: creationId },
        });
        outItems.push({ json: { ...(publishRes.data as Record<string, unknown>), creationId, mediaType } });
      }
      return { main: outItems };
    }

    case 'facebook': {
      const cred = findCred();
      if (!cred || (!cred.value && !cred.hasValue)) {
        throw new Error('Select a Facebook Page Access Token credential.');
      }
      const action = String(params.action || 'create_post');
      if (!['list_posts', 'post_photo', 'create_post'].includes(action)) throw new Error('Unsupported Facebook action.');
      const pageId = String(resolveExpression(String(params.pageId || ''), inputItems[0] || { json: {} }, 0, nodeOutputsByName)).trim();
      if (!pageId) throw new Error('Facebook Page ID is required.');
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      applyCredentialToHeaders(cred, headers);
      const base = `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}`;

      if (action === 'list_posts') {
        const limit = Math.max(1, Math.min(50, Number(params.limit || 10)));
        const res = await callProxyHttp({
          url: `${base}/posts?fields=id,message,created_time,permalink_url&limit=${limit}`,
          method: 'GET',
          headers,
          credentialId: cred.id,
        });
        const list = (res.data as { data?: unknown[] })?.data || [res.data];
        return { main: list.map((p) => ({ json: p as Record<string, unknown> })) };
      }

      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const outItems: DataItem[] = [];
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const message = String(resolveExpression(String(params.message || ''), item, i, nodeOutputsByName)).trim();
        if (action === 'post_photo') {
          const imageUrl = String(resolveExpression(String(params.imageUrl || ''), item, i, nodeOutputsByName)).trim();
          if (!imageUrl) throw new Error('Facebook Photo Image URL is required.');
          const res = await callProxyHttp({
            url: `${base}/photos`,
            method: 'POST',
            headers,
            credentialId: cred.id,
            body: { url: imageUrl, ...(message ? { caption: message } : {}) },
          });
          outItems.push({ json: res.data as Record<string, unknown> });
        } else {
          const linkUrl = String(resolveExpression(String(params.linkUrl || ''), item, i, nodeOutputsByName)).trim();
          if (!message && !linkUrl) throw new Error('Facebook Page post requires a message or link URL.');
          const res = await callProxyHttp({
            url: `${base}/feed`,
            method: 'POST',
            headers,
            credentialId: cred.id,
            body: { ...(message ? { message } : {}), ...(linkUrl ? { link: linkUrl } : {}) },
          });
          outItems.push({ json: res.data as Record<string, unknown> });
        }
      }
      return { main: outItems };
    }

    case 'threads': {
      const cred = findCred();
      if (!cred || (!cred.value && !cred.hasValue)) {
        throw new Error('Select a Meta Threads OAuth 2.0 Bearer Token credential.');
      }
      const action = String(params.action || 'create_post');
      const userId = String(resolveExpression(String(params.threadsUserId || 'me'), inputItems[0] || { json: {} }, 0, nodeOutputsByName)).trim() || 'me';
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      applyCredentialToHeaders(cred, headers);
      const base = `https://graph.threads.net/v1.0/${encodeURIComponent(userId)}`;

      if (action === 'get_profile') {
        const res = await callProxyHttp({
          url: `${base}?fields=id,username,name,threads_profile_picture_url,threads_biography`,
          method: 'GET',
          headers,
          credentialId: cred.id,
        });
        return { main: [{ json: res.data as Record<string, unknown> }] };
      }

      if (action === 'list_posts') {
        const limit = Math.max(1, Math.min(50, Number(params.limit || 10)));
        const res = await callProxyHttp({
          url: `${base}/threads?fields=id,media_type,text,permalink,timestamp,username&limit=${limit}`,
          method: 'GET',
          headers,
          credentialId: cred.id,
        });
        const list = (res.data as { data?: unknown[] })?.data || [res.data];
        return { main: list.map((t) => ({ json: t as Record<string, unknown> })) };
      }

      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const outItems: DataItem[] = [];
      const mediaType = String(params.mediaType || 'TEXT');
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const text = String(resolveExpression(String(params.text || ''), item, i, nodeOutputsByName)).trim();
        const imageUrl = String(resolveExpression(String(params.imageUrl || ''), item, i, nodeOutputsByName)).trim();
        if (mediaType === 'IMAGE' && !imageUrl) throw new Error('Threads Image Post requires an Image URL.');
        if (!text && mediaType === 'TEXT') throw new Error('Threads Post Text cannot be empty.');
        const containerRes = await callProxyHttp({
          url: `${base}/threads`,
          method: 'POST',
          headers,
          credentialId: cred.id,
          body: {
            media_type: mediaType,
            ...(text ? { text } : {}),
            ...(mediaType === 'IMAGE' ? { image_url: imageUrl } : {}),
          },
        });
        const creationId = (containerRes.data as { id?: string })?.id;
        if (!creationId) throw new Error('Threads container creation did not return a creation ID.');

        const publishRes = await callProxyHttp({
          url: `${base}/threads_publish`,
          method: 'POST',
          headers,
          credentialId: cred.id,
          body: { creation_id: creationId },
        });
        outItems.push({ json: { ...(publishRes.data as Record<string, unknown>), creationId, text } });
      }
      return { main: outItems };
    }

    case 'tiktok': {
      const cred = findCred();
      if (!cred || (!cred.value && !cred.hasValue)) {
        throw new Error('Select a TikTok OAuth 2.0 Bearer Token credential.');
      }
      const action = String(params.action || 'get_user_info');
      const headers: Record<string, string> = { 'Content-Type': 'application/json; charset=UTF-8' };
      applyCredentialToHeaders(cred, headers);
      const base = 'https://open.tiktokapis.com/v2';

      if (action === 'get_user_info') {
        const res = await callProxyHttp({
          url: `${base}/user/info/?fields=open_id,union_id,avatar_url,display_name`,
          method: 'GET',
          headers,
          credentialId: cred.id,
        });
        const user = (res.data as { data?: { user?: unknown } })?.data?.user || res.data;
        return { main: [{ json: user as Record<string, unknown> }] };
      }

      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const outItems: DataItem[] = [];
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        if (action === 'get_publish_status') {
          const publishId = String(resolveExpression(String(params.publishId || ''), item, i, nodeOutputsByName)).trim();
          if (!publishId) throw new Error('TikTok Publish ID is required.');
          const res = await callProxyHttp({
            url: `${base}/post/publish/status/fetch/`,
            method: 'POST',
            headers,
            credentialId: cred.id,
            body: { publish_id: publishId },
          });
          outItems.push({ json: res.data as Record<string, unknown> });
        } else {
          const videoUrl = String(resolveExpression(String(params.videoUrl || ''), item, i, nodeOutputsByName)).trim();
          const title = String(resolveExpression(String(params.title || ''), item, i, nodeOutputsByName)).trim();
          const privacyLevel = String(params.privacyLevel || 'SELF_ONLY');
          if (!videoUrl) throw new Error('TikTok Verified Public Video URL is required.');
          const res = await callProxyHttp({
            url: `${base}/post/publish/video/init/`,
            method: 'POST',
            headers,
            credentialId: cred.id,
            body: {
              post_info: {
                title,
                privacy_level: privacyLevel,
                disable_duet: false,
                disable_comment: false,
                disable_stitch: false,
              },
              source_info: {
                source: 'PULL_FROM_URL',
                video_url: videoUrl,
              },
            },
          });
          outItems.push({ json: res.data as Record<string, unknown> });
        }
      }
      return { main: outItems };
    }

    case 'linkedin': {
      const cred = findCred();
      if (!cred || (!cred.value && !cred.hasValue)) {
        throw new Error('Select a LinkedIn OAuth 2.0 Bearer Token credential.');
      }
      const action = String(params.action || 'create_post');
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'LinkedIn-Version': '202411',
        'X-Restli-Protocol-Version': '2.0.0',
      };
      applyCredentialToHeaders(cred, headers);

      if (action === 'get_profile') {
        const res = await callProxyHttp({
          url: 'https://api.linkedin.com/v2/userinfo',
          method: 'GET',
          headers,
          credentialId: cred.id,
        });
        return { main: [{ json: res.data as Record<string, unknown> }] };
      }

      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const outItems: DataItem[] = [];
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const authorUrn = String(resolveExpression(String(params.authorUrn || ''), item, i, nodeOutputsByName)).trim();
        const text = String(resolveExpression(String(params.text || ''), item, i, nodeOutputsByName)).trim();
        const linkUrl = String(resolveExpression(String(params.linkUrl || ''), item, i, nodeOutputsByName)).trim();
        const articleTitle = String(resolveExpression(String(params.articleTitle || ''), item, i, nodeOutputsByName)).trim();
        const visibility = String(params.visibility || 'PUBLIC');
        if (!authorUrn || !authorUrn.startsWith('urn:li:') || authorUrn.endsWith(':')) {
          throw new Error('LinkedIn Author URN is required (e.g. urn:li:person:12345 or urn:li:organization:67890).');
        }
        if (!text) throw new Error('LinkedIn Post Commentary cannot be empty.');
        const body: Record<string, unknown> = {
          author: authorUrn,
          commentary: text,
          visibility,
          distribution: {
            feedDistribution: 'MAIN_FEED',
            targetEntities: [],
            thirdPartyDistributionChannels: [],
          },
          lifecycleState: 'PUBLISHED',
          isReshareDisabledByAuthor: false,
        };
        if (linkUrl) {
          body.content = {
            article: {
              source: linkUrl,
              title: articleTitle || text.slice(0, 80),
            },
          };
        }
        const res = await callProxyHttp({
          url: 'https://api.linkedin.com/rest/posts',
          method: 'POST',
          headers,
          credentialId: cred.id,
          body,
        });
        const restliId = res.headers?.['x-restli-id'] || res.headers?.['X-RestLi-Id'] || null;
        const baseObj = typeof res.data === 'object' && res.data !== null ? (res.data as Record<string, unknown>) : {};
        outItems.push({ json: { ...baseObj, postId: restliId, created: true, authorUrn, text } });
      }
      return { main: outItems };
    }

    case 'x_twitter': {
      const cred = findCred();
      if (!cred || (!cred.value && !cred.hasValue)) {
        throw new Error('Select an X API v2 OAuth 2.0 / Bearer Token credential.');
      }
      const action = String(params.action || 'create_post');
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      applyCredentialToHeaders(cred, headers);
      const base = 'https://api.x.com/2';

      if (action === 'get_me') {
        const res = await callProxyHttp({
          url: `${base}/users/me?user.fields=id,name,username,public_metrics`,
          method: 'GET',
          headers,
          credentialId: cred.id,
        });
        const user = (res.data as { data?: unknown })?.data || res.data;
        return { main: [{ json: user as Record<string, unknown> }] };
      }

      if (action === 'search_recent') {
        const query = String(resolveExpression(String(params.query || ''), inputItems[0] || { json: {} }, 0, nodeOutputsByName)).trim();
        if (!query) throw new Error('X Search Query is required.');
        const maxResults = Math.max(10, Math.min(100, Number(params.maxResults || 10)));
        const res = await callProxyHttp({
          url: `${base}/tweets/search/recent?query=${encodeURIComponent(query)}&max_results=${maxResults}&tweet.fields=created_at,author_id,public_metrics`,
          method: 'GET',
          headers,
          credentialId: cred.id,
        });
        const tweets = (res.data as { data?: unknown[] })?.data || [res.data];
        return { main: tweets.map((t) => ({ json: t as Record<string, unknown> })) };
      }

      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const outItems: DataItem[] = [];
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const text = String(resolveExpression(String(params.text || ''), item, i, nodeOutputsByName)).trim();
        const replyToTweetId = String(resolveExpression(String(params.replyToTweetId || ''), item, i, nodeOutputsByName)).trim();
        if (!text) throw new Error('X Post Text cannot be empty.');
        const res = await callProxyHttp({
          url: `${base}/tweets`,
          method: 'POST',
          headers,
          credentialId: cred.id,
          body: {
            text,
            ...(replyToTweetId ? { reply: { in_reply_to_tweet_id: replyToTweetId } } : {}),
          },
        });
        const created = (res.data as { data?: unknown })?.data || res.data;
        outItems.push({ json: created as Record<string, unknown> });
      }
      return { main: outItems };
    }

    // --- CORE HTTP & WEBHOOK ---
    case 'http_request': {
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const outItems: DataItem[] = [];
      const cred = findCred();

      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const rawUrl = String(params.url || '');
        let finalUrl = String(resolveExpression(rawUrl, item, i, nodeOutputsByName));

        const queryPairs = Array.isArray(params.queryParams) ? (params.queryParams as KeyValuePair[]) : [];
        if (queryPairs.length > 0) {
          try {
            const urlObj = new URL(finalUrl);
            for (const q of queryPairs) {
              if (q.key.trim()) {
                const resolvedVal = resolveExpression(q.value, item, i, nodeOutputsByName);
                urlObj.searchParams.set(q.key.trim(), String(resolvedVal ?? ''));
              }
            }
            finalUrl = urlObj.toString();
          } catch {
            // Leave raw URL
          }
        }

        const headerMap: Record<string, string> = {};
        const headerPairs = Array.isArray(params.headers) ? (params.headers as KeyValuePair[]) : [];
        for (const h of headerPairs) {
          if (h.key.trim()) {
            headerMap[h.key.trim()] = String(resolveExpression(h.value, item, i, nodeOutputsByName) ?? '');
          }
        }

        applyCredentialToHeaders(cred, headerMap);

        let resolvedBody: unknown = undefined;
        const rawBody = String(params.body || '').trim();
        if (rawBody && String(params.method || 'GET').toUpperCase() !== 'GET') {
          const interpolated = String(resolveExpression(rawBody, item, i, nodeOutputsByName));
          try {
            resolvedBody = JSON.parse(interpolated);
          } catch {
            resolvedBody = interpolated;
          }
        }

        const payload = await callProxyHttp({
          url: finalUrl,
          method: String(params.method || 'GET'),
          headers: headerMap,
          body: resolvedBody,
          credentialId: cred?.id,
        });

        const data = payload.data;
        const wrapArray = params.wrapArrayAsItems !== false;
        if (wrapArray && Array.isArray(data)) {
          for (const entry of data) {
            outItems.push({
              json:
                typeof entry === 'object' && entry !== null
                  ? (entry as Record<string, unknown>)
                  : { data: entry },
            });
          }
        } else if (typeof data === 'object' && data !== null) {
          outItems.push({ json: data as Record<string, unknown> });
        } else {
          outItems.push({ json: { data, status: payload.status } });
        }
      }

      return { main: outItems };
    }

    case 'slack_webhook': {
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const webhookUrl = String(params.webhookUrl || '').trim();
      const channel = String(params.channel || '#ops-alerts');
      const outItems: DataItem[] = [];

      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const msg = String(
          resolveExpression(String(params.message || ''), item, i, nodeOutputsByName)
        );
        if (webhookUrl) {
          await callProxyHttp({
            url: webhookUrl,
            method: 'POST',
            body: { channel, text: msg },
          });
        }
        outItems.push({
          json: {
            ...item.json,
            notification: {
              channel,
              message: msg,
              dispatched: Boolean(webhookUrl),
              mode: webhookUrl ? 'live-webhook' : 'preview-payload',
              sentAt: new Date().toISOString(),
            },
          },
        });
      }
      return { main: outItems };
    }

    case 'set_fields': {
      const keepOnlySet = Boolean(params.keepOnlySet);
      const assignments = Array.isArray(params.assignments)
        ? (params.assignments as SetFieldAssignment[])
        : [];
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];

      const outItems = itemsToProcess.map((item, i) => {
        const nextJson: Record<string, unknown> = keepOnlySet ? {} : { ...item.json };
        for (const field of assignments) {
          if (!field.name.trim()) continue;
          const resolved = resolveExpression(field.value, item, i, nodeOutputsByName);
          if (field.type === 'number') {
            const n = Number(resolved);
            nextJson[field.name.trim()] = Number.isNaN(n) ? 0 : n;
          } else if (field.type === 'boolean') {
            nextJson[field.name.trim()] =
              typeof resolved === 'boolean'
                ? resolved
                : String(resolved).toLowerCase() === 'true';
          } else if (field.type === 'json') {
            if (typeof resolved === 'object' && resolved !== null) {
              nextJson[field.name.trim()] = resolved;
            } else {
              try {
                nextJson[field.name.trim()] = JSON.parse(String(resolved));
              } catch {
                nextJson[field.name.trim()] = resolved;
              }
            }
          } else {
            nextJson[field.name.trim()] = resolved === undefined ? '' : String(resolved);
          }
        }
        return { json: nextJson };
      });
      return { main: outItems };
    }

    case 'code': {
      const codeBody = String(params.jsCode || 'return items;');
      const response = await fetchJsonSafe<{items?:unknown[]}>('/api/code/execute',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({code:codeBody,items:inputItems}), signal
      },{retries:0});
      const result = response.data.items;
      if (!Array.isArray(result)) {
        throw new Error('Code node must return an array of items: [{ json: { ... } }]');
      }
      const normalized: DataItem[] = result.map((entry) => {
        if (entry && typeof entry === 'object' && 'json' in entry && typeof entry.json === 'object') {
          return { json: entry.json as Record<string, unknown> };
        }
        if (entry && typeof entry === 'object') {
          return { json: entry as Record<string, unknown> };
        }
        return { json: { value: entry } };
      });
      return { main: normalized };
    }

    case 'split_out': {
      const field = String(params.fieldToSplitOut || 'data');
      const outItems: DataItem[] = [];
      for (const item of inputItems) {
        const val = getPathValue(item.json, field);
        if (Array.isArray(val)) {
          for (const entry of val) {
            outItems.push({
              json:
                typeof entry === 'object' && entry !== null
                  ? (entry as Record<string, unknown>)
                  : { [field]: entry },
            });
          }
        } else {
          outItems.push(item);
        }
      }
      return { main: outItems };
    }

    case 'aggregate': {
      const dest = String(params.destinationField || 'records').trim() || 'records';
      return {
        main: [
          {
            json: {
              [dest]: inputItems.map((it) => it.json),
              count: inputItems.length,
            },
          },
        ],
      };
    }

    case 'if': {
      const leftExpr = String(params.leftValue || '');
      const op = (params.operator as ConditionOperator) || 'equals';
      const rightVal = String(params.rightValue || '');
      const trueItems: DataItem[] = [];
      const falseItems: DataItem[] = [];

      inputItems.forEach((item, i) => {
        const leftResolved = resolveExpression(leftExpr, item, i, nodeOutputsByName);
        if (evaluateCondition(leftResolved, op, rightVal)) {
          trueItems.push(item);
        } else {
          falseItems.push(item);
        }
      });

      return { true: trueItems, false: falseItems };
    }

    case 'switch': {
      const expr = String(params.expression || '');
      const c0 = String(params.case0Value || '');
      const c1 = String(params.case1Value || '');
      const r0: DataItem[] = [];
      const r1: DataItem[] = [];
      const fb: DataItem[] = [];

      inputItems.forEach((item, i) => {
        const val = String(resolveExpression(expr, item, i, nodeOutputsByName) ?? '');
        if (val === c0) r0.push(item);
        else if (val === c1) r1.push(item);
        else fb.push(item);
      });

      return { route_0: r0, route_1: r1, fallback: fb };
    }

    case 'filter': {
      const leftExpr = String(params.leftValue || '');
      const op = (params.operator as ConditionOperator) || 'not_empty';
      const rightVal = String(params.rightValue || '');
      const kept = inputItems.filter((item, i) => {
        const leftResolved = resolveExpression(leftExpr, item, i, nodeOutputsByName);
        return evaluateCondition(leftResolved, op, rightVal);
      });
      return { main: kept };
    }

    case 'merge': {
      const in1 = inputsByHandle['input_1'] ?? [];
      const in2 = inputsByHandle['input_2'] ?? [];
      const mode = String(params.mode || 'append');
      if (mode === 'combine') {
        const maxLen = Math.max(in1.length, in2.length);
        const merged: DataItem[] = [];
        for (let i = 0; i < maxLen; i++) {
          merged.push({
            json: {
              ...(in1[i]?.json || {}),
              ...(in2[i]?.json || {}),
            },
          });
        }
        return { main: merged };
      }
      return { main: [...in1, ...in2] };
    }

    case 'wait': {
      const ms = Math.min(Math.max(Number(params.durationMs || 500), 50), 10000);
      await new Promise((resolve) => setTimeout(resolve, ms));
      return { main: inputItems };
    }

    case 'loop_batches': {
      const batchSize = Math.max(1, Number(params.batchSize || 5));
      const includeMeta = params.includeBatchMeta !== false;
      const totalBatches = Math.max(1, Math.ceil(inputItems.length / batchSize));
      const batchItems: DataItem[] = inputItems.map((item, idx) => {
        const batchIndex = Math.floor(idx / batchSize);
        if (!includeMeta) return item;
        return {
          json: {
            ...item.json,
            _batch: {
              batchIndex,
              batchNumber: batchIndex + 1,
              totalBatches,
              batchSize,
              indexInBatch: idx % batchSize,
            },
          },
        };
      });
      const doneItems: DataItem[] = [
        {
          json: {
            totalItems: inputItems.length,
            batchSize,
            totalBatches,
            completedAt: new Date().toISOString(),
          },
        },
      ];
      return { batch: batchItems, done: doneItems };
    }

    case 'parallel_fork': {
      const tag = params.tagBranchName !== false;
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      return {
        branch_a: itemsToProcess.map((it) => ({
          json: tag ? { ...it.json, _branch: 'branch_a' } : { ...it.json },
        })),
        branch_b: itemsToProcess.map((it) => ({
          json: tag ? { ...it.json, _branch: 'branch_b' } : { ...it.json },
        })),
      };
    }

    case 'error_branch': {
      const reqList = String(params.requiredFields || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const fallbackMessage = String(params.fallbackMessage || 'Missing required fields');
      const successItems: DataItem[] = [];
      const errorItems: DataItem[] = [];

      for (const item of inputItems) {
        const missing = reqList.filter((fieldPath) => {
          const val = getPathValue(item.json, fieldPath);
          return val === undefined || val === null || String(val).trim() === '';
        });
        if (missing.length === 0) {
          successItems.push(item);
        } else {
          errorItems.push({
            json: {
              ...item.json,
              _error: {
                message: fallbackMessage,
                missingFields: missing,
              },
            },
          });
        }
      }
      return { success: successItems, error: errorItems };
    }

    case 'sub_workflow': {
      const targetId = String(params.targetWorkflowId || '').trim();
      if (!targetId) {
        throw new Error('Select a target workflow in Execute Sub-Workflow parameters.');
      }
      if (targetId === currentWorkflowId) {
        throw new Error('A workflow cannot recursively invoke itself directly.');
      }
      if (recursionDepth >= 3) {
        throw new Error('Maximum sub-workflow nesting depth (3) reached.');
      }
      const targetWf = allWorkflows.find((w) => w.id === targetId);
      if (!targetWf) {
        throw new Error(`Target sub-workflow (${targetId}) was not found.`);
      }
      const subExec = await executeWorkflow({
        workflow: targetWf,
        credentials,
        allWorkflows,
        mode: 'single_node',
        webhookPayload: inputItems.map((it) => it.json),
        recursionDepth: recursionDepth + 1,
        ...policy,
        signal,
      });
      if (subExec.status === 'error') {
        throw new Error(`Sub-workflow "${targetWf.name}" failed: ${subExec.errorMessage}`);
      }
      const lastNodeId = subExec.executionOrder[subExec.executionOrder.length - 1];
      const lastRes = lastNodeId ? subExec.nodeResults[lastNodeId] : undefined;
      const outItems = lastRes ? Object.values(lastRes.outputByHandle).flat() : [];
      return {
        main:
          outItems.length > 0
            ? outItems
            : [{ json: { subWorkflow: targetWf.name, status: 'completed' } }],
      };
    }

    default:
      return { main: inputItems };
  }
}

export interface ExecuteWorkflowOptions {
  workflow: Workflow;
  credentials: Credential[];
  allWorkflows?: Workflow[];
  mode?: 'manual' | 'webhook' | 'schedule' | 'single_node';
  targetNodeId?: string;
  webhookPayload?: unknown;
  disabledConnectorTypes?: string[];
  codeNodeEnabled?: boolean;
  codeNodeDeniedReason?: string;
  recursionDepth?: number;
  signal?: AbortSignal;
  onNodeStart?: (nodeId: string) => void;
  onNodeComplete?: (result: NodeExecutionResult) => void;
}

export async function executeWorkflow({
  workflow,
  credentials,
  allWorkflows = [],
  mode = 'manual',
  targetNodeId,
  webhookPayload,
  disabledConnectorTypes = [],
  codeNodeEnabled = false,
  codeNodeDeniedReason,
  recursionDepth = 0,
  signal,
  onNodeStart,
  onNodeComplete,
}: ExecuteWorkflowOptions): Promise<ExecutionRecord> {
  const startedMs = Date.now();
  const startedAt = new Date().toISOString();
  const disabledSet = new Set(disabledConnectorTypes);
  const executableNodes = workflow.nodes.filter((n) => n.type !== 'sticky_note');
  const nodeMap = new Map(executableNodes.map((n) => [n.id, n]));

  const triggers = executableNodes.filter((n) => NODE_CATALOG_MAP[n.type]?.isTrigger);
  const startNodes = triggers.length > 0
    ? triggers.filter((node) => !paymentTriggerMode(node.type) || node.id === targetNodeId)
    : executableNodes.slice(0, 1);

  let allowedIds: Set<string> | null = null;
  if (targetNodeId && nodeMap.has(targetNodeId)) {
    allowedIds = new Set<string>([targetNodeId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const edge of workflow.edges) {
        if (allowedIds.has(edge.target) && !allowedIds.has(edge.source)) {
          allowedIds.add(edge.source);
          changed = true;
        }
      }
    }
  }

  const nodeResults: Record<string, NodeExecutionResult> = {};
  const nodeOutputsByName: Record<string, DataItem[]> = {};
  const executionOrder: string[] = [];

  const visited = new Set<string>();
  const queue: string[] = startNodes
    .filter((n) => !allowedIds || allowedIds.has(n.id))
    .map((n) => n.id);

  let overallError = !queue.length && triggers.some((node) => paymentTriggerMode(node.type))
    ? 'This workflow starts when a matching standalone payment is verified.' : undefined;

  while (queue.length > 0 && !signal?.aborted) {
    const currentId = queue.shift()!;
    if (visited.has(currentId)) continue;
    const node = nodeMap.get(currentId);
    if (!node || (paymentTriggerMode(node.type) && node.id !== targetNodeId)) continue;

    const incomingEdges = workflow.edges.filter(
      (e) => e.target === currentId && (!allowedIds || allowedIds.has(e.source))
    );
    const pendingUpstream = incomingEdges.some(
      (e) => !visited.has(e.source) && queue.includes(e.source)
    );
    if (pendingUpstream) {
      queue.push(currentId);
      continue;
    }

    visited.add(currentId);
    executionOrder.push(currentId);

    const inputsByHandle: Record<string, DataItem[]> = {};
    const combinedInputs: DataItem[] = [];

    for (const edge of incomingEdges) {
      const upstreamRes = nodeResults[edge.source];
      if (!upstreamRes || upstreamRes.status === 'error' || upstreamRes.status === 'skipped') {
        continue;
      }
      const itemsFromEdge = upstreamRes.outputByHandle[edge.sourceHandle] ?? [];
      if (!inputsByHandle[edge.targetHandle]) {
        inputsByHandle[edge.targetHandle] = [];
      }
      inputsByHandle[edge.targetHandle].push(...itemsFromEdge);
      combinedInputs.push(...itemsFromEdge);
    }

    const isTrigger = NODE_CATALOG_MAP[node.type]?.isTrigger;
    if (!isTrigger && incomingEdges.length > 0 && combinedInputs.length === 0) {
      const skippedResult: NodeExecutionResult = {
        nodeId: node.id,
        nodeName: node.name,
        nodeType: node.type,
        status: 'skipped',
        startedAt: new Date().toISOString(),
        durationMs: 0,
        inputItems: [],
        outputByHandle: {},
      };
      nodeResults[node.id] = skippedResult;
      onNodeComplete?.(skippedResult);
      continue;
    }

    onNodeStart?.(node.id);
    const nodeStartMs = Date.now();
    const nodeStartedAt = new Date().toISOString();

    try {
      if (node.type === 'code' && !codeNodeEnabled) {
        throw new Error(codeNodeDeniedReason || 'JavaScript Code nodes are currently disabled by the Super Admin.');
      }
      if (disabledSet.has(node.type)) {
        throw new Error(`Connector "${NODE_CATALOG_MAP[node.type]?.name || node.type}" is disabled by the Super Admin.`);
      }
      const outputByHandle = await executeSingleNode(
        node,
        combinedInputs,
        inputsByHandle,
        credentials,
        nodeOutputsByName,
        allWorkflows,
        workflow.id,
        recursionDepth,
        isTrigger ? webhookPayload : undefined,
        signal,
        { disabledConnectorTypes, codeNodeEnabled, codeNodeDeniedReason }
      );
      if (signal?.aborted) break;

      const durationMs = Date.now() - nodeStartMs;
      const result: NodeExecutionResult = {
        nodeId: node.id,
        nodeName: node.name,
        nodeType: node.type,
        status: 'success',
        startedAt: nodeStartedAt,
        durationMs,
        inputItems: combinedInputs,
        outputByHandle,
      };
      nodeResults[node.id] = result;
      nodeOutputsByName[node.name] = Object.values(outputByHandle).flat();
      onNodeComplete?.(result);

      const outgoing = workflow.edges.filter(
        (e) => e.source === node.id && (!allowedIds || allowedIds.has(e.target))
      );
      for (const edge of outgoing) {
        if (!visited.has(edge.target) && !queue.includes(edge.target)) {
          queue.push(edge.target);
        }
      }
    } catch (err) {
      if (signal?.aborted) break;
      const durationMs = Date.now() - nodeStartMs;
      const msg = err instanceof Error ? err.message : 'Node execution failed';
      overallError = `${node.name}: ${msg}`;
      const errorResult: NodeExecutionResult = {
        nodeId: node.id,
        nodeName: node.name,
        nodeType: node.type,
        status: 'error',
        startedAt: nodeStartedAt,
        durationMs,
        inputItems: combinedInputs,
        outputByHandle: {},
        error: msg,
      };
      nodeResults[node.id] = errorResult;
      onNodeComplete?.(errorResult);
      break;
    }
  }

  return {
    id: `exec_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    workflowId: workflow.id,
    workflowName: workflow.name,
    mode,
    status: overallError || signal?.aborted ? 'error' : 'success',
    startedAt,
    durationMs: Date.now() - startedMs,
    nodeResults,
    executionOrder,
    errorMessage: signal?.aborted ? 'Execution cancelled; completed external effects are not reversed.' : overallError,
  };
}
