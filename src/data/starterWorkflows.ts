import type { Workflow, WorkflowNode } from '../types/workflow.ts';

const nowIso = new Date().toISOString();

export const STARTER_WORKFLOWS: Workflow[] = [
  {
    id: 'wf_user_enrichment',
    name: 'API User Enrichment & Tier Routing',
    description: 'Fetches live users from JSONPlaceholder, normalizes fields in JS, and routes VIP accounts vs standard accounts.',
    flowType: 'standard',
    active: true,
    createdAt: nowIso,
    updatedAt: nowIso,
    groups: [
      {
        id: 'grp_tiers',
        title: 'Tier Routing Logic',
        color: 'indigo',
        position: { x: 880, y: 95 },
        size: { width: 575, height: 360 },
      },
    ],
    nodes: [
      {
        id: 'n_note_1',
        type: 'sticky_note',
        name: 'Pipeline Overview',
        position: { x: 80, y: 60 },
        parameters: {
          content: 'Click "Test Workflow" to fetch live users, enrich domains in JavaScript, and split accounts into Priority vs Standard tiers.',
          color: 'slate',
          width: 320,
          height: 112,
        },
      },
      {
        id: 'n_trigger_1',
        type: 'manual_trigger',
        name: 'When clicking Test',
        position: { x: 80, y: 240 },
        parameters: {
          samplePayload: JSON.stringify([{ source: 'studio-test', batch: 1 }], null, 2),
        },
      },
      {
        id: 'n_http_1',
        type: 'http_request',
        name: 'Fetch Directory Users',
        position: { x: 350, y: 240 },
        parameters: {
          method: 'GET',
          url: 'https://jsonplaceholder.typicode.com/users',
          credentialId: '',
          headers: [],
          queryParams: [],
          body: '',
          wrapArrayAsItems: true,
        },
      },
      {
        id: 'n_code_1',
        type: 'code',
        name: 'Normalize Profiles',
        position: { x: 630, y: 240 },
        parameters: {
          jsCode: `return items.map((item) => {\n  const u = item.json;\n  return {\n    json: {\n      id: u.id,\n      name: u.name,\n      email: String(u.email || '').toLowerCase(),\n      company: u.company?.name || 'Independent',\n      city: u.address?.city || 'Remote',\n      domain: String(u.website || '').replace(/^https?:\\/\\//, '')\n    }\n  };\n});`,
        },
      },
      {
        id: 'n_if_1',
        type: 'if',
        name: 'ID <= 4 (Priority)?',
        position: { x: 910, y: 240 },
        parameters: {
          leftValue: '{{ $json.id }}',
          operator: 'lte',
          rightValue: '4',
        },
      },
      {
        id: 'n_set_vip',
        type: 'set_fields',
        name: 'Assign Priority Tier',
        position: { x: 1200, y: 130 },
        parameters: {
          keepOnlySet: false,
          assignments: [
            { id: 'a1', name: 'tier', type: 'string', value: 'priority' },
            { id: 'a2', name: 'slaHours', type: 'number', value: '4' },
          ],
        },
      },
      {
        id: 'n_set_std',
        type: 'set_fields',
        name: 'Assign Standard Tier',
        position: { x: 1200, y: 350 },
        parameters: {
          keepOnlySet: false,
          assignments: [
            { id: 'b1', name: 'tier', type: 'string', value: 'standard' },
            { id: 'b2', name: 'slaHours', type: 'number', value: '24' },
          ],
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'n_trigger_1', sourceHandle: 'main', target: 'n_http_1', targetHandle: 'main' },
      { id: 'e2', source: 'n_http_1', sourceHandle: 'main', target: 'n_code_1', targetHandle: 'main' },
      { id: 'e3', source: 'n_code_1', sourceHandle: 'main', target: 'n_if_1', targetHandle: 'main' },
      { id: 'e4', source: 'n_if_1', sourceHandle: 'true', target: 'n_set_vip', targetHandle: 'main' },
      { id: 'e5', source: 'n_if_1', sourceHandle: 'false', target: 'n_set_std', targetHandle: 'main' },
    ],
  },
  {
    id: 'wf_ai_ticket_triage',
    name: 'AI Support Ticket Classifier & Triage',
    description: 'Uses Gemini 4 Hydrogen to classify incoming support tickets into Billing, Technical, or General queues and draft instant replies.',
    flowType: 'ai_agent',
    active: true,
    createdAt: nowIso,
    updatedAt: nowIso,
    groups: [
      {
        id: 'grp_queues',
        title: 'Queue Assignment & Reply',
        color: 'coral',
        position: { x: 660, y: 65 },
        size: { width: 290, height: 415 },
      },
    ],
    nodes: [
      {
        id: 't_hook',
        type: 'webhook',
        name: 'Support Ticket Webhook',
        position: { x: 90, y: 240 },
        parameters: {
          hookId: 'support-triage',
          method: 'POST',
          testBody: JSON.stringify(
            {
              ticketId: 'TCK-2041',
              customerEmail: 'maya@acme-corp.io',
              message: 'Our production webhook started returning HTTP 502 errors after updating the API endpoint.',
            },
            null,
            2
          ),
        },
      },
      {
        id: 't_cls',
        type: 'ai_classifier',
        name: 'Classify Intent (Gemini)',
        position: { x: 380, y: 240 },
        parameters: {
          provider: 'gemini',
          model: 'gemini-4-hydrogen',
          credentialId: '',
          inputText: '{{ $json.message }}',
          category0: 'billing',
          category0Desc: 'Invoices, refunds, card failures, subscription changes',
          category1: 'technical',
          category1Desc: 'API errors, 502/500 bugs, SDK issues, outages',
        },
      },
      {
        id: 't_ai_reply',
        type: 'ai_text',
        name: 'Draft Engineering Brief',
        position: { x: 690, y: 240 },
        parameters: {
          provider: 'gemini',
          model: 'gemini-4-hydrogen',
          credentialId: '',
          systemPrompt: 'You are a concise technical triage specialist.',
          prompt: 'Write a 2-sentence engineering triage note and customer acknowledgement for:\n{{ $json.message }}',
          outputFormat: 'text',
          outputField: 'triageSummary',
        },
      },
      {
        id: 't_billing_set',
        type: 'set_fields',
        name: 'Route to Billing Queue',
        position: { x: 690, y: 100 },
        parameters: {
          keepOnlySet: false,
          assignments: [{ id: 'f1', name: 'assignedTeam', type: 'string', value: 'finance-ops' }],
        },
      },
      {
        id: 't_other_set',
        type: 'set_fields',
        name: 'Route to General Desk',
        position: { x: 690, y: 380 },
        parameters: {
          keepOnlySet: false,
          assignments: [{ id: 'f2', name: 'assignedTeam', type: 'string', value: 'customer-success' }],
        },
      },
    ],
    edges: [
      { id: 'te1', source: 't_hook', sourceHandle: 'main', target: 't_cls', targetHandle: 'main' },
      { id: 'te2', source: 't_cls', sourceHandle: 'cat_0', target: 't_billing_set', targetHandle: 'main' },
      { id: 'te3', source: 't_cls', sourceHandle: 'cat_1', target: 't_ai_reply', targetHandle: 'main' },
      { id: 'te4', source: 't_cls', sourceHandle: 'other', target: 't_other_set', targetHandle: 'main' },
    ],
  },
  {
    id: 'wf_github_ai_brief',
    name: 'GitHub Repo AI Summary Brief',
    description: 'Fetches live repository metadata via the GitHub connector and generates an executive engineering brief with Gemini 4 Hydrogen.',
    flowType: 'scheduled_batch',
    active: false,
    createdAt: nowIso,
    updatedAt: nowIso,
    nodes: [
      {
        id: 'ga_sched',
        type: 'schedule',
        name: 'Daily Digest Schedule',
        position: { x: 90, y: 220 },
        parameters: {
          intervalValue: 24,
          intervalUnit: 'hours',
          cronExpression: '0 9 * * *',
        },
      },
      {
        id: 'ga_gh',
        type: 'github',
        name: 'Fetch Vite Repository',
        position: { x: 380, y: 220 },
        parameters: {
          action: 'get_repo',
          owner: 'vitejs',
          repo: 'vite',
          credentialId: '',
        },
      },
      {
        id: 'ga_ai',
        type: 'ai_text',
        name: 'Summarize Health (Gemini)',
        position: { x: 670, y: 220 },
        parameters: {
          provider: 'gemini',
          model: 'gemini-4-hydrogen',
          credentialId: '',
          systemPrompt: 'Summarize open-source repository activity in 3 crisp bullet points.',
          prompt: 'Repo: {{ $json.full_name }}\nStars: {{ $json.stargazers_count }}\nOpen Issues: {{ $json.open_issues_count }}\nDescription: {{ $json.description }}',
          outputFormat: 'text',
          outputField: 'executiveSummary',
        },
      },
    ],
    edges: [
      { id: 'gae1', source: 'ga_sched', sourceHandle: 'main', target: 'ga_gh', targetHandle: 'main' },
      { id: 'gae2', source: 'ga_gh', sourceHandle: 'main', target: 'ga_ai', targetHandle: 'main' },
    ],
  },
];

export interface WorkflowTemplate {
  id: string;
  name: string;
  category: string;
  platforms: string[];
  description: string;
  nodeCount: number;
  featuredRealtime?: boolean;
  workflow: Omit<Workflow, 'id' | 'createdAt' | 'updatedAt'>;
}

function sequentialTemplate(
  id: string,
  name: string,
  category: string,
  description: string,
  platforms: string[],
  flowType: Workflow['flowType'],
  steps: Omit<WorkflowNode, 'id' | 'position'>[]
): WorkflowTemplate {
  const nodes = steps.map((step, index) => ({ ...step, id: `step_${index + 1}`, position: { x: 90 + index * 285, y: 210 } }));
  return {
    id, name, category, description, platforms, nodeCount: nodes.length,
    workflow: {
      name, description, flowType, active: false, nodes,
      edges: nodes.slice(1).map((node, index) => ({ id: `edge_${index + 1}`, source: nodes[index].id, target: node.id, sourceHandle: 'main', targetHandle: 'main' })),
    },
  };
}

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  {
    id: 'tpl_realtime_always_on',
    name: 'Background Heartbeat Test',
    category: 'Realtime & Background',
    platforms: ['Schedule (15s)', 'HTTP Request', 'JavaScript', 'Edit Fields'],
    description:
      'Test background server execution after closing or exiting the browser. Polls a live JSON endpoint every 15 seconds, formats status in JS, and writes live server logs & insights when published.',
    nodeCount: 4,
    featuredRealtime: true,
    workflow: {
      name: 'Background Heartbeat Monitor',
      description: 'Runs continuously on the server every 15 seconds once published while signed in.',
      flowType: 'scheduled_batch',
      active: false,
      nodes: [
        {
          id: 'rt_note',
          type: 'sticky_note',
          name: 'Server Test Guide',
          position: { x: 80, y: 40 },
          parameters: {
            content: '1. Sign in via Account in sidebar. 2. Click Publish on this workflow. 3. Close this tab or exit — the server runs every 15s and logs results to Logs & Insights.',
            color: 'emerald',
            width: 390,
            height: 112,
          },
        },
        {
          id: 'rt_sched',
          type: 'schedule',
          name: 'Every 15s Heartbeat',
          position: { x: 80, y: 220 },
          parameters: {
            intervalValue: 15,
            intervalUnit: 'seconds',
            cronExpression: '*/15 * * * * *',
          },
        },
        {
          id: 'rt_http',
          type: 'http_request',
          name: 'Ping Live Health Endpoint',
          position: { x: 370, y: 220 },
          parameters: {
            method: 'GET',
            url: 'https://jsonplaceholder.typicode.com/todos/1',
            credentialId: '',
            headers: [],
            queryParams: [],
            body: '',
            wrapArrayAsItems: false,
          },
        },
        {
          id: 'rt_code',
          type: 'code',
          name: 'Format Heartbeat Check',
          position: { x: 660, y: 220 },
          parameters: {
            jsCode: `return items.map((item) => ({\n  json: {\n    taskId: item.json.id ?? 1,\n    title: item.json.title || 'ok',\n    checkedAt: new Date().toISOString(),\n    status: 'healthy'\n  }\n}));`,
          },
        },
        {
          id: 'rt_set',
          type: 'set_fields',
          name: 'Tag Realtime Run',
          position: { x: 950, y: 220 },
          parameters: {
            keepOnlySet: false,
            assignments: [
              { id: 'rt_a1', name: 'pipeline', type: 'string', value: 'always-on-test' },
              { id: 'rt_a2', name: 'verified', type: 'boolean', value: 'true' },
            ],
          },
        },
      ],
      edges: [
        { id: 'rte1', source: 'rt_sched', sourceHandle: 'main', target: 'rt_http', targetHandle: 'main' },
        { id: 'rte2', source: 'rt_http', sourceHandle: 'main', target: 'rt_code', targetHandle: 'main' },
        { id: 'rte3', source: 'rt_code', sourceHandle: 'main', target: 'rt_set', targetHandle: 'main' },
      ],
    },
  },
  {
    id: 'tpl_ai_support_triage',
    name: 'AI Support Ticket Classifier & Triage',
    category: 'AI & Agents',
    platforms: ['Webhook', 'Gemini 4 Hydrogen', 'Edit Fields'],
    description: 'Classifies incoming support tickets into Billing, Technical, or General branches and generates an engineering triage draft.',
    nodeCount: 5,
    workflow: {
      name: 'AI Support Ticket Classifier & Triage',
      description: 'Classifies support tickets with Gemini 4 Hydrogen and routes to specialized queues.',
      flowType: 'ai_agent',
      active: false,
      groups: STARTER_WORKFLOWS[1].groups,
      nodes: STARTER_WORKFLOWS[1].nodes,
      edges: STARTER_WORKFLOWS[1].edges,
    },
  },
  {
    id: 'tpl_ai_lead_extractor',
    name: 'AI Lead Enrichment & Structured Extractor',
    category: 'AI & Agents',
    platforms: ['Manual Trigger', 'Gemini 4 Hydrogen', 'HubSpot CRM'],
    description: 'Extracts company, urgency, and action items from raw inbound notes into structured JSON ready for HubSpot CRM.',
    nodeCount: 4,
    workflow: {
      name: 'AI Lead Enrichment & Structured Extractor',
      description: 'Extracts structured JSON fields from inbound inquiry emails and prepares CRM sync.',
      flowType: 'ai_agent',
      active: false,
      nodes: [
        {
          id: 'al_1',
          type: 'manual_trigger',
          name: 'Inbound Inquiry Sample',
          position: { x: 90, y: 220 },
          parameters: {
            samplePayload: JSON.stringify(
              [
                {
                  email: 'elena@northstar.ai',
                  body: 'Hi team, Elena Vance from Northstar AI here. We need 150 enterprise seats rolled out before Q2 and want a security review this week.',
                },
              ],
              null,
              2
            ),
          },
        },
        {
          id: 'al_2',
          type: 'ai_extractor',
          name: 'Extract Lead Schema',
          position: { x: 380, y: 220 },
          parameters: {
            provider: 'gemini',
            model: 'gemini-4-hydrogen',
            credentialId: '',
            inputText: '{{ $json.body }}',
            schemaDescription:
              'contactName (string), company (string), seatCount (number), urgency (low|medium|high), nextAction (string)',
          },
        },
        {
          id: 'al_3',
          type: 'set_fields',
          name: 'Flatten CRM Record',
          position: { x: 670, y: 220 },
          parameters: {
            keepOnlySet: true,
            assignments: [
              { id: 'c1', name: 'email', type: 'string', value: '{{ $json.email }}' },
              { id: 'c2', name: 'contactName', type: 'string', value: '{{ $json.extracted.contactName }}' },
              { id: 'c3', name: 'company', type: 'string', value: '{{ $json.extracted.company }}' },
              { id: 'c4', name: 'urgency', type: 'string', value: '{{ $json.extracted.urgency }}' },
            ],
          },
        },
        {
          id: 'al_4',
          type: 'hubspot',
          name: 'Sync to HubSpot CRM',
          position: { x: 960, y: 220 },
          parameters: {
            action: 'create_contact',
            email: '{{ $json.email }}',
            firstName: '{{ $json.contactName }}',
            credentialId: '',
          },
        },
      ],
      edges: [
        { id: 'ale1', source: 'al_1', sourceHandle: 'main', target: 'al_2', targetHandle: 'main' },
        { id: 'ale2', source: 'al_2', sourceHandle: 'main', target: 'al_3', targetHandle: 'main' },
        { id: 'ale3', source: 'al_3', sourceHandle: 'main', target: 'al_4', targetHandle: 'main' },
      ],
    },
  },
  {
    id: 'tpl_github_ai_brief',
    name: 'GitHub Repo AI Summary Brief',
    category: 'DevOps & Engineering',
    platforms: ['Schedule', 'GitHub', 'Gemini 4 Hydrogen'],
    description: 'Fetches live GitHub repository metadata and generates a daily executive status brief via Gemini 4 Hydrogen.',
    nodeCount: 3,
    workflow: {
      name: 'GitHub Repo AI Summary Brief',
      description: 'Polls GitHub repository health and summarizes activity with Gemini.',
      flowType: 'scheduled_batch',
      active: false,
      nodes: STARTER_WORKFLOWS[2].nodes,
      edges: STARTER_WORKFLOWS[2].edges,
    },
  },
  {
    id: 'tpl_github_linear_sync',
    name: 'GitHub Issues to Linear & Slack',
    category: 'DevOps & Engineering',
    platforms: ['GitHub', 'AI Text', 'Linear', 'Slack'],
    description: 'Fetches open repository issues from GitHub, summarizes severity with AI, and dispatches updates to Slack.',
    nodeCount: 4,
    workflow: {
      name: 'GitHub Issues to Linear & Slack',
      description: 'Syncs open GitHub issues with AI triage summaries to Slack.',
      flowType: 'standard',
      active: false,
      nodes: [
        {
          id: 'gl_1',
          type: 'manual_trigger',
          name: 'Trigger Sync',
          position: { x: 90, y: 220 },
          parameters: { samplePayload: '[{"repo":"vite"}]' },
        },
        {
          id: 'gl_2',
          type: 'github',
          name: 'List GitHub Issues',
          position: { x: 370, y: 220 },
          parameters: {
            action: 'list_issues',
            owner: 'vitejs',
            repo: 'vite',
            credentialId: '',
          },
        },
        {
          id: 'gl_3',
          type: 'code',
          name: 'Top 3 Issues',
          position: { x: 650, y: 220 },
          parameters: {
            jsCode: `return items.slice(0, 3).map(it => ({\n  json: {\n    number: it.json.number,\n    title: it.json.title,\n    url: it.json.html_url,\n    author: it.json.user?.login\n  }\n}));`,
          },
        },
        {
          id: 'gl_4',
          type: 'slack',
          name: 'Post to Slack',
          position: { x: 930, y: 220 },
          parameters: {
            action: 'send_message',
            channel: '#engineering',
            webhookUrl: '',
            credentialId: '',
            message: 'Issue #{{ $json.number }}: {{ $json.title }} ({{ $json.url }})',
          },
        },
      ],
      edges: [
        { id: 'gle1', source: 'gl_1', sourceHandle: 'main', target: 'gl_2', targetHandle: 'main' },
        { id: 'gle2', source: 'gl_2', sourceHandle: 'main', target: 'gl_3', targetHandle: 'main' },
        { id: 'gle3', source: 'gl_3', sourceHandle: 'main', target: 'gl_4', targetHandle: 'main' },
      ],
    },
  },
  {
    id: 'tpl_stripe_invoice_alert',
    name: 'Stripe Payment Alert & AI Receipt',
    category: 'E-Commerce & Finance',
    platforms: ['Webhook', 'IF', 'Gemini 4 Hydrogen', 'SendGrid'],
    description: 'Listens for Stripe payment webhooks, checks high-value thresholds, drafts a personalized receipt, and emails via SendGrid.',
    nodeCount: 4,
    workflow: {
      name: 'Stripe Payment Alert & AI Receipt',
      description: 'Automates high-value payment alerts and personalized SendGrid thank-you emails.',
      flowType: 'webhook_event',
      active: false,
      nodes: [
        {
          id: 'st_1',
          type: 'webhook',
          name: 'Payment Webhook',
          position: { x: 90, y: 220 },
          parameters: {
            hookId: 'stripe-payments',
            method: 'POST',
            testBody: JSON.stringify(
              { customerName: 'Marcus Chen', email: 'marcus@studio.dev', amount: 499, plan: 'Enterprise Annual' },
              null,
              2
            ),
          },
        },
        {
          id: 'st_2',
          type: 'if',
          name: 'Amount >= $250?',
          position: { x: 370, y: 220 },
          parameters: { leftValue: '{{ $json.amount }}', operator: 'gte', rightValue: '250' },
        },
        {
          id: 'st_3',
          type: 'ai_text',
          name: 'Draft VIP Email',
          position: { x: 660, y: 150 },
          parameters: {
            provider: 'gemini',
            model: 'gemini-4-hydrogen',
            credentialId: '',
            systemPrompt: 'Write a warm 3-sentence onboarding welcome note.',
            prompt: 'Customer: {{ $json.customerName }}, Plan: {{ $json.plan }}, Amount: ${{ $json.amount }}',
            outputFormat: 'text',
            outputField: 'emailBody',
          },
        },
        {
          id: 'st_4',
          type: 'sendgrid',
          name: 'Send via SendGrid',
          position: { x: 950, y: 150 },
          parameters: {
            fromEmail: 'billing@flowcraft.app',
            toEmail: '{{ $json.email }}',
            subject: 'Welcome to {{ $json.plan }}',
            bodyText: '{{ $json.emailBody }}',
            credentialId: '',
          },
        },
      ],
      edges: [
        { id: 'ste1', source: 'st_1', sourceHandle: 'main', target: 'st_2', targetHandle: 'main' },
        { id: 'ste2', source: 'st_2', sourceHandle: 'true', target: 'st_3', targetHandle: 'main' },
        { id: 'ste3', source: 'st_3', sourceHandle: 'main', target: 'st_4', targetHandle: 'main' },
      ],
    },
  },
  {
    id: 'tpl_notion_airtable_sync',
    name: 'Notion & Airtable Knowledge Sync',
    category: 'Productivity & CRM',
    platforms: ['Manual Trigger', 'HTTP Request', 'Notion', 'Airtable'],
    description: 'Fetches external records, enriches fields, and pushes structured entries into Notion databases and Airtable bases.',
    nodeCount: 4,
    workflow: {
      name: 'Notion & Airtable Knowledge Sync',
      description: 'Synchronizes API records into Notion and Airtable.',
      flowType: 'standard',
      active: false,
      nodes: [
        {
          id: 'na_1',
          type: 'manual_trigger',
          name: 'Start Sync',
          position: { x: 90, y: 220 },
          parameters: { samplePayload: '[{"batch":"weekly"}]' },
        },
        {
          id: 'na_2',
          type: 'http_request',
          name: 'Fetch Posts API',
          position: { x: 370, y: 220 },
          parameters: {
            method: 'GET',
            url: 'https://jsonplaceholder.typicode.com/posts?_limit=3',
            credentialId: '',
            headers: [],
            queryParams: [],
            body: '',
            wrapArrayAsItems: true,
          },
        },
        {
          id: 'na_3',
          type: 'ai_text',
          name: 'Generate Tags (Gemini)',
          position: { x: 650, y: 220 },
          parameters: {
            provider: 'gemini',
            model: 'gemini-3.1-flash-lite',
            credentialId: '',
            systemPrompt: 'Return 3 comma-separated topic keywords only.',
            prompt: 'Title: {{ $json.title }}\nBody: {{ $json.body }}',
            outputFormat: 'text',
            outputField: 'tags',
          },
        },
        {
          id: 'na_4',
          type: 'notion',
          name: 'Save to Notion',
          position: { x: 940, y: 220 },
          parameters: {
            action: 'create_page',
            databaseId: '',
            title: '{{ $json.title }}',
            credentialId: '',
          },
        },
      ],
      edges: [
        { id: 'nae1', source: 'na_1', sourceHandle: 'main', target: 'na_2', targetHandle: 'main' },
        { id: 'nae2', source: 'na_2', sourceHandle: 'main', target: 'na_3', targetHandle: 'main' },
        { id: 'nae3', source: 'na_3', sourceHandle: 'main', target: 'na_4', targetHandle: 'main' },
      ],
    },
  },
  {
    id: 'tpl_user_enrichment',
    name: 'API User Enrichment & Tier Routing',
    category: 'API & Data',
    platforms: ['Manual Trigger', 'HTTP Request', 'JavaScript', 'IF'],
    description: 'Fetches live users from JSONPlaceholder, normalizes fields in JS, and routes Priority vs Standard accounts.',
    nodeCount: 6,
    workflow: {
      name: 'API User Enrichment & Tier Routing (Copy)',
      description: STARTER_WORKFLOWS[0].description,
      flowType: 'standard',
      active: false,
      groups: STARTER_WORKFLOWS[0].groups,
      nodes: STARTER_WORKFLOWS[0].nodes,
      edges: STARTER_WORKFLOWS[0].edges,
    },
  },
  {
    id: 'tpl_social_digest',
    name: 'Multi-Channel AI Digest Broadcast',
    category: 'Notifications',
    platforms: ['Schedule', 'HTTP Request', 'Gemini 4 Hydrogen', 'Discord', 'Telegram'],
    description: 'Polls a news/API feed on schedule, condenses updates with Gemini 4 Hydrogen, and broadcasts to Discord and Telegram.',
    nodeCount: 5,
    workflow: {
      name: 'Multi-Channel AI Digest Broadcast',
      description: 'Automated daily digest summarized by AI and broadcast to Discord and Telegram.',
      flowType: 'scheduled_batch',
      active: false,
      nodes: [
        {
          id: 'sd_1',
          type: 'schedule',
          name: 'Morning Schedule',
          position: { x: 90, y: 230 },
          parameters: { intervalValue: 24, intervalUnit: 'hours', cronExpression: '0 8 * * *' },
        },
        {
          id: 'sd_2',
          type: 'http_request',
          name: 'Fetch Feed Items',
          position: { x: 370, y: 230 },
          parameters: {
            method: 'GET',
            url: 'https://jsonplaceholder.typicode.com/posts?_limit=3',
            credentialId: '',
            headers: [],
            queryParams: [],
            body: '',
            wrapArrayAsItems: true,
          },
        },
        {
          id: 'sd_3',
          type: 'aggregate',
          name: 'Combine Feed',
          position: { x: 640, y: 230 },
          parameters: { destinationField: 'posts' },
        },
        {
          id: 'sd_4',
          type: 'ai_text',
          name: 'Write Digest (Gemini)',
          position: { x: 920, y: 230 },
          parameters: {
            provider: 'gemini',
            model: 'gemini-4-hydrogen',
            credentialId: '',
            systemPrompt: 'Create a short, crisp 3-line daily digest.',
            prompt: 'Summarize these posts:\n{{ $json.posts }}',
            outputFormat: 'text',
            outputField: 'digest',
          },
        },
        {
          id: 'sd_5',
          type: 'discord',
          name: 'Broadcast to Discord',
          position: { x: 1200, y: 150 },
          parameters: {
            webhookUrl: '',
            username: 'A2U Digest',
            content: '{{ $json.digest }}',
          },
        },
        {
          id: 'sd_6',
          type: 'telegram',
          name: 'Broadcast to Telegram',
          position: { x: 1200, y: 310 },
          parameters: {
            action: 'send_message',
            targetMode: 'bot_dm_all',
            chatId: '',
            text: '{{ $json.digest }}',
            credentialId: '',
          },
        },
      ],
      edges: [
        { id: 'sde1', source: 'sd_1', sourceHandle: 'main', target: 'sd_2', targetHandle: 'main' },
        { id: 'sde2', source: 'sd_2', sourceHandle: 'main', target: 'sd_3', targetHandle: 'main' },
        { id: 'sde3', source: 'sd_3', sourceHandle: 'main', target: 'sd_4', targetHandle: 'main' },
        { id: 'sde4', source: 'sd_4', sourceHandle: 'main', target: 'sd_5', targetHandle: 'main' },
        { id: 'sde5', source: 'sd_4', sourceHandle: 'main', target: 'sd_6', targetHandle: 'main' },
      ],
    },
  },
  {
    id: 'tpl_shopify_telegram_sheets',
    name: 'Shopify Order Alert to Telegram & Sheets',
    category: 'E-Commerce & Finance',
    platforms: ['Schedule', 'Shopify', 'Telegram', 'Google Sheets'],
    description: 'Polls recent Shopify store orders, notifies your Telegram Bot DM directly, and appends new rows to Google Sheets.',
    nodeCount: 4,
    workflow: {
      name: 'Shopify Order Alert to Telegram & Sheets',
      description: 'Streams Shopify orders into Telegram Bot DMs and Google Sheets.',
      flowType: 'scheduled_batch',
      active: false,
      nodes: [
        {
          id: 'sh_1',
          type: 'schedule',
          name: 'Every 30m Order Check',
          position: { x: 80, y: 220 },
          parameters: { intervalValue: 30, intervalUnit: 'minutes', cronExpression: '*/30 * * * *' },
        },
        {
          id: 'sh_2',
          type: 'shopify',
          name: 'Fetch Recent Orders',
          position: { x: 370, y: 220 },
          parameters: { action: 'list_orders', storeDomain: 'your-store.myshopify.com', limit: 5, credentialId: '' },
        },
        {
          id: 'sh_3',
          type: 'telegram',
          name: 'Notify Bot DM',
          position: { x: 670, y: 140 },
          parameters: {
            action: 'send_message',
            targetMode: 'bot_dm_latest',
            chatId: '',
            text: 'New Shopify order #{{ $json.order_number }} · ${{ $json.total_price }}',
            credentialId: '',
          },
        },
        {
          id: 'sh_4',
          type: 'google_sheets',
          name: 'Log Order Row',
          position: { x: 670, y: 310 },
          parameters: {
            action: 'append_row',
            spreadsheetId: '',
            range: 'Orders!A:D',
            valuesJson: '[["{{ $json.order_number }}", "{{ $json.email }}", "{{ $json.total_price }}"]]',
            credentialId: '',
          },
        },
      ],
      edges: [
        { id: 'she1', source: 'sh_1', sourceHandle: 'main', target: 'sh_2', targetHandle: 'main' },
        { id: 'she2', source: 'sh_2', sourceHandle: 'main', target: 'sh_3', targetHandle: 'main' },
        { id: 'she3', source: 'sh_2', sourceHandle: 'main', target: 'sh_4', targetHandle: 'main' },
      ],
    },
  },
  {
    id: 'tpl_error_branch_guard',
    name: 'Payload Guard with Error Branch & Bot Alert',
    category: 'Reliability & Flow',
    platforms: ['Webhook', 'Try / Error Guard', 'Edit Fields', 'Telegram'],
    description: 'Validates incoming webhook payloads for required fields, routes valid records forward, and alerts your Telegram Bot on malformed inputs.',
    nodeCount: 4,
    workflow: {
      name: 'Payload Guard with Error Branch',
      description: 'Separates valid webhook payloads from malformed items using Try / Error Guard.',
      flowType: 'webhook_event',
      active: false,
      nodes: [
        {
          id: 'eb_1',
          type: 'webhook',
          name: 'Inbound Records Hook',
          position: { x: 80, y: 220 },
          parameters: {
            hookId: 'guarded-ingest',
            method: 'POST',
            testBody: JSON.stringify(
              [
                { id: 'rec_1', email: 'valid@company.io', plan: 'pro' },
                { id: 'rec_2', email: '', plan: 'free' },
              ],
              null,
              2
            ),
          },
        },
        {
          id: 'eb_2',
          type: 'error_branch',
          name: 'Require ID & Email',
          position: { x: 370, y: 220 },
          parameters: { requiredFields: 'id, email', fallbackMessage: 'Record missing email or id' },
        },
        {
          id: 'eb_3',
          type: 'set_fields',
          name: 'Mark Validated',
          position: { x: 670, y: 140 },
          parameters: {
            keepOnlySet: false,
            assignments: [{ id: 'eb_a1', name: 'validated', type: 'boolean', value: 'true' }],
          },
        },
        {
          id: 'eb_4',
          type: 'telegram',
          name: 'Alert Bad Record',
          position: { x: 670, y: 310 },
          parameters: {
            action: 'send_message',
            targetMode: 'bot_dm_latest',
            chatId: '',
            text: 'Validation error on {{ $json.id }}: {{ $json._error }}',
            credentialId: '',
          },
        },
      ],
      edges: [
        { id: 'ebe1', source: 'eb_1', sourceHandle: 'main', target: 'eb_2', targetHandle: 'main' },
        { id: 'ebe2', source: 'eb_2', sourceHandle: 'success', target: 'eb_3', targetHandle: 'main' },
        { id: 'ebe3', source: 'eb_2', sourceHandle: 'error', target: 'eb_4', targetHandle: 'main' },
      ],
    },
  },
  {
    id: 'tpl_loop_hubspot_batch',
    name: 'Batch Lead Scoring Loop & HubSpot Sync',
    category: 'Productivity & CRM',
    platforms: ['Manual Trigger', 'HTTP Request', 'Loop Over Items', 'HubSpot CRM'],
    description: 'Fetches contacts in bulk, splits them into controlled batches, enriches priority scores in JavaScript, and syncs to HubSpot.',
    nodeCount: 5,
    workflow: {
      name: 'Batch Lead Scoring Loop & HubSpot Sync',
      description: 'Processes contact batches with controlled Loop Over Items iteration.',
      flowType: 'scheduled_batch',
      active: false,
      nodes: [
        {
          id: 'lb_1',
          type: 'manual_trigger',
          name: 'Run Batch Sync',
          position: { x: 80, y: 220 },
          parameters: { samplePayload: '[{"batchSource":"crm-import"}]' },
        },
        {
          id: 'lb_2',
          type: 'http_request',
          name: 'Load Contacts Feed',
          position: { x: 350, y: 220 },
          parameters: {
            method: 'GET',
            url: 'https://jsonplaceholder.typicode.com/users',
            credentialId: '',
            headers: [],
            queryParams: [],
            body: '',
            wrapArrayAsItems: true,
          },
        },
        {
          id: 'lb_3',
          type: 'loop_batches',
          name: 'Chunk in Batches of 3',
          position: { x: 630, y: 220 },
          parameters: { batchSize: 3, includeBatchMeta: true },
        },
        {
          id: 'lb_4',
          type: 'code',
          name: 'Compute Lead Score',
          position: { x: 920, y: 150 },
          parameters: {
            jsCode: `return items.map((item) => ({\n  json: {\n    email: item.json.email,\n    firstName: String(item.json.name || '').split(' ')[0],\n    leadScore: item.json.company?.name ? 85 : 50\n  }\n}));`,
          },
        },
        {
          id: 'lb_5',
          type: 'hubspot',
          name: 'Upsert HubSpot Contact',
          position: { x: 1200, y: 150 },
          parameters: {
            action: 'create_contact',
            email: '{{ $json.email }}',
            firstName: '{{ $json.firstName }}',
            credentialId: '',
          },
        },
      ],
      edges: [
        { id: 'lbe1', source: 'lb_1', sourceHandle: 'main', target: 'lb_2', targetHandle: 'main' },
        { id: 'lbe2', source: 'lb_2', sourceHandle: 'main', target: 'lb_3', targetHandle: 'main' },
        { id: 'lbe3', source: 'lb_3', sourceHandle: 'batch', target: 'lb_4', targetHandle: 'main' },
        { id: 'lbe4', source: 'lb_4', sourceHandle: 'main', target: 'lb_5', targetHandle: 'main' },
      ],
    },
  },
  {
    id: 'tpl_parallel_fork_ai',
    name: 'Parallel Fork AI Sentiment & Keyword Merge',
    category: 'AI & Agents',
    platforms: ['Manual Trigger', 'Parallel Fork', 'Gemini 4 Hydrogen', 'Merge'],
    description: 'Fans out incoming customer feedback to two parallel AI tasks (sentiment + action items) and merges results back together.',
    nodeCount: 5,
    workflow: {
      name: 'Parallel Fork AI Dual Analyzer',
      description: 'Runs sentiment analysis and action-item extraction in parallel before merging.',
      flowType: 'ai_agent',
      active: false,
      nodes: [
        {
          id: 'pf_1',
          type: 'manual_trigger',
          name: 'Feedback Sample',
          position: { x: 80, y: 230 },
          parameters: {
            samplePayload: JSON.stringify(
              [{ customer: 'Nadia', feedback: 'Love the speed of the editor, but export logs could load faster on mobile.' }],
              null,
              2
            ),
          },
        },
        {
          id: 'pf_2',
          type: 'parallel_fork',
          name: 'Fork Analysis',
          position: { x: 350, y: 230 },
          parameters: { tagBranchName: true },
        },
        {
          id: 'pf_3',
          type: 'ai_text',
          name: 'Analyze Sentiment',
          position: { x: 640, y: 120 },
          parameters: {
            provider: 'gemini',
            model: 'gemini-3.1-flash-lite',
            credentialId: '',
            systemPrompt: 'Respond with one word: positive, neutral, or mixed.',
            prompt: '{{ $json.feedback }}',
            outputFormat: 'text',
            outputField: 'sentiment',
          },
        },
        {
          id: 'pf_4',
          type: 'ai_text',
          name: 'Extract Action Item',
          position: { x: 640, y: 340 },
          parameters: {
            provider: 'gemini',
            model: 'gemini-4-hydrogen',
            credentialId: '',
            systemPrompt: 'Summarize the single concrete product improvement requested.',
            prompt: '{{ $json.feedback }}',
            outputFormat: 'text',
            outputField: 'actionItem',
          },
        },
        {
          id: 'pf_5',
          type: 'merge',
          name: 'Combine Analyses',
          position: { x: 950, y: 230 },
          parameters: { mode: 'append' },
        },
      ],
      edges: [
        { id: 'pfe1', source: 'pf_1', sourceHandle: 'main', target: 'pf_2', targetHandle: 'main' },
        { id: 'pfe2', source: 'pf_2', sourceHandle: 'branch_a', target: 'pf_3', targetHandle: 'main' },
        { id: 'pfe3', source: 'pf_2', sourceHandle: 'branch_b', target: 'pf_4', targetHandle: 'main' },
        { id: 'pfe4', source: 'pf_3', sourceHandle: 'main', target: 'pf_5', targetHandle: 'input_1' },
        { id: 'pfe5', source: 'pf_4', sourceHandle: 'main', target: 'pf_5', targetHandle: 'input_2' },
      ],
    },
  },
  {
    id: 'tpl_airtable_ai_digest',
    name: 'Airtable Pipeline Watcher & AI Digest',
    category: 'Productivity & CRM',
    platforms: ['Schedule', 'Airtable', 'Aggregate', 'Gemini 4 Hydrogen', 'Slack'],
    description: 'Polls Airtable CRM records on schedule, bundles them into a digest with Gemini 4 Hydrogen, and posts a team update to Slack.',
    nodeCount: 5,
    workflow: {
      name: 'Airtable Pipeline Watcher & AI Digest',
      description: 'Aggregates Airtable leads into a daily Slack AI summary.',
      flowType: 'scheduled_batch',
      active: false,
      nodes: [
        {
          id: 'at_1',
          type: 'schedule',
          name: 'Weekday 9AM Schedule',
          position: { x: 80, y: 220 },
          parameters: { intervalValue: 24, intervalUnit: 'hours', cronExpression: '0 9 * * 1-5' },
        },
        {
          id: 'at_2',
          type: 'airtable',
          name: 'List Airtable Leads',
          position: { x: 350, y: 220 },
          parameters: { action: 'list_records', baseId: '', tableName: 'Leads', fieldsJson: '{}', credentialId: '' },
        },
        {
          id: 'at_3',
          type: 'aggregate',
          name: 'Group Records',
          position: { x: 630, y: 220 },
          parameters: { destinationField: 'leads' },
        },
        {
          id: 'at_4',
          type: 'ai_text',
          name: 'Summarize Pipeline',
          position: { x: 910, y: 220 },
          parameters: {
            provider: 'gemini',
            model: 'gemini-4-hydrogen',
            credentialId: '',
            systemPrompt: 'Summarize these CRM leads in 3 crisp bullet points.',
            prompt: '{{ $json.leads }}',
            outputFormat: 'text',
            outputField: 'summary',
          },
        },
        {
          id: 'at_5',
          type: 'slack',
          name: 'Post to #sales-ops',
          position: { x: 1190, y: 220 },
          parameters: {
            action: 'send_message',
            channel: '#sales-ops',
            webhookUrl: '',
            credentialId: '',
            message: '{{ $json.summary }}',
          },
        },
      ],
      edges: [
        { id: 'ate1', source: 'at_1', sourceHandle: 'main', target: 'at_2', targetHandle: 'main' },
        { id: 'ate2', source: 'at_2', sourceHandle: 'main', target: 'at_3', targetHandle: 'main' },
        { id: 'ate3', source: 'at_3', sourceHandle: 'main', target: 'at_4', targetHandle: 'main' },
        { id: 'ate4', source: 'at_4', sourceHandle: 'main', target: 'at_5', targetHandle: 'main' },
      ],
    },
  },
  sequentialTemplate(
    'tpl_inventory_reorder', 'Inventory Reorder Queue', 'E-Commerce & Finance',
    'Filter sample stock records below the reorder point and prepare purchase quantities.',
    ['Manual Trigger', 'Filter', 'Edit Fields'], 'standard', [
      { type: 'manual_trigger', name: 'Sample inventory', parameters: { samplePayload: '[{"sku":"A-15","stock":3},{"sku":"B-20","stock":14}]' } },
      { type: 'filter', name: 'Stock below five', parameters: { leftValue: '{{ $json.stock }}', operator: 'lt', rightValue: '5' } },
      { type: 'set_fields', name: 'Set purchase quantity', parameters: { assignments: [{ id: 'qty', name: 'reorderQuantity', type: 'number', value: '20' }] } },
    ]
  ),
  sequentialTemplate(
    'tpl_invoice_aging', 'Invoice Aging Report', 'E-Commerce & Finance',
    'Keep overdue invoices and calculate the remaining balance from sample invoice data.',
    ['Manual Trigger', 'Filter', 'JavaScript'], 'standard', [
      { type: 'manual_trigger', name: 'Sample invoices', parameters: { samplePayload: '[{"invoice":"INV-20","daysOverdue":18,"total":300,"paid":100},{"invoice":"INV-21","daysOverdue":0,"total":140,"paid":140}]' } },
      { type: 'filter', name: 'Past due', parameters: { leftValue: '{{ $json.daysOverdue }}', operator: 'gt', rightValue: '0' } },
      { type: 'code', name: 'Calculate remaining balance', parameters: { jsCode: 'return items.map(({ json }) => ({ json: { invoice: json.invoice, daysOverdue: json.daysOverdue, balance: Number(json.total) - Number(json.paid) } }));' } },
    ]
  ),
  sequentialTemplate(
    'tpl_contact_cleanup', 'Contact Import Cleanup', 'Productivity & CRM',
    'Normalize email addresses, remove incomplete records and deduplicate an imported contact list.',
    ['Manual Trigger', 'JavaScript'], 'standard', [
      { type: 'manual_trigger', name: 'Sample contacts', parameters: { samplePayload: '[{"name":"  Nara  ","email":" NARA@example.test "},{"name":"Nara duplicate","email":"nara@example.test"},{"name":"Missing Email"}]' } },
      { type: 'code', name: 'Clean and deduplicate contacts', parameters: { jsCode: 'const contacts = new Map(); for (const { json } of items) { const email = String(json.email || "").trim().toLowerCase(); if (email && !contacts.has(email)) contacts.set(email, { json: { email, name: String(json.name || "").trim() } }); } return [...contacts.values()];' } },
    ]
  ),
  sequentialTemplate(
    'tpl_support_webhook', 'Support Ticket Intake', 'API & Data',
    'Accept a support ticket and map its ID, summary and priority into a consistent record. A sample payload is included.',
    ['Webhook', 'Edit Fields'], 'webhook_event', [
      { type: 'webhook', name: 'Support ticket webhook', parameters: { hookId: 'support-intake', method: 'POST', testBody: '{"id":"T-108","subject":"Unable to open invoice","priority":"normal"}' } },
      { type: 'set_fields', name: 'Normalize ticket', parameters: { keepOnlySet: true, assignments: [
        { id: 'ticket', name: 'ticketId', type: 'string', value: '{{ $json.id }}' },
        { id: 'summary', name: 'summary', type: 'string', value: '{{ $json.subject }}' },
        { id: 'priority', name: 'priority', type: 'string', value: '{{ $json.priority }}' },
      ] } },
    ]
  ),
  sequentialTemplate(
    'tpl_scheduled_marker', 'Hourly Scheduler Check', 'Reliability & Flow',
    'Record a timestamped scheduler check every hour after publishing. The workflow needs no external API.',
    ['Schedule', 'JavaScript'], 'scheduled_batch', [
      { type: 'schedule', name: 'Every hour', parameters: { intervalValue: 1, intervalUnit: 'hours', cronExpression: '0 * * * *' } },
      { type: 'code', name: 'Record check time', parameters: { jsCode: 'return [{ json: { check: "scheduler", status: "ok", checkedAt: $now } }];' } },
    ]
  ),
  sequentialTemplate(
    'tpl_gitlab_teams_mr', 'GitLab Merge Requests to Microsoft Teams', 'DevOps & Engineering',
    'Inspect GitLab merge requests on schedule, summarize highlights with AI, and post an update card to Microsoft Teams.',
    ['Schedule', 'GitLab', 'AI Text', 'Microsoft Teams'], 'scheduled_batch', [
      { type: 'schedule', name: 'Daily Standup Trigger', parameters: { intervalValue: 24, intervalUnit: 'hours', cronExpression: '0 9 * * 1-5' } },
      { type: 'gitlab', name: 'List GitLab MRs', parameters: { action: 'list_mrs', baseUrl: 'https://gitlab.com', projectPath: 'gitlab-org/gitlab', credentialId: '' } },
      { type: 'ai_text', name: 'Summarize Merge Requests', parameters: { provider: 'deepseek', model: 'deepseek-chat', systemPrompt: 'Summarize open merge requests concisely for engineering standup.', prompt: '{{ $json }}', outputField: 'summary' } },
      { type: 'microsoft_teams', name: 'Post to Teams Channel', parameters: { webhookUrl: '', title: 'GitLab MR Digest', message: '{{ $json.summary }}', themeColor: 'EA4B2B' } },
    ]
  ),
  sequentialTemplate(
    'tpl_zendesk_whatsapp_escalation', 'Zendesk Urgent Ticket to WhatsApp & Jira', 'Customer Ops',
    'Filter urgent customer support tickets, notify on-call responders via WhatsApp Business, and file an engineering issue in Jira Cloud.',
    ['Webhook', 'Zendesk', 'IF', 'WhatsApp Business', 'Jira Cloud'], 'webhook_event', [
      { type: 'webhook', name: 'Support Webhook', parameters: { hookId: 'zendesk-urgent', method: 'POST', testBody: '{"subject":"Checkout gateway timeout","priority":"urgent","phone":"+15551234567","description":"Merchant saw 504 on invoice step."}' } },
      { type: 'if', name: 'Is Urgent?', parameters: { leftValue: '{{ $json.priority }}', operator: 'equals', rightValue: 'urgent' } },
      { type: 'whatsapp', name: 'Alert On-Call WhatsApp', parameters: { action: 'send_text', phoneNumberId: '', toPhone: '{{ $json.phone }}', bodyText: 'Urgent escalation: {{ $json.subject }}', credentialId: '' } },
      { type: 'jira', name: 'Create Jira Escalation', parameters: { action: 'create_issue', domain: 'your-team.atlassian.net', projectKey: 'OPS', issueType: 'Bug', summary: '{{ $json.subject }}', description: '{{ $json.description }}', credentialId: '' } },
    ]
  ),
];
