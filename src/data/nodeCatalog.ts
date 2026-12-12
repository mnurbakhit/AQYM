import type { NodeCatalogItem, NodeTypeId, WorkflowFlowType } from '../types/workflow.ts';

import { CHECKOUT_NODE_TYPES, GATEWAYS, GATEWAY_NAMES, PAYMENT_NODE_TYPES } from './billing.ts';

export const FLOW_TYPE_OPTIONS: { id: WorkflowFlowType; label: string; description: string }[] = [
  { id: 'standard', label: 'Standard Pipeline', description: 'Sequential trigger-to-action automation' },
  { id: 'webhook_event', label: 'Event Webhook', description: 'Real-time HTTP listener & response flow' },
  { id: 'scheduled_batch', label: 'Scheduled Batch', description: 'Periodic cron or interval data sync' },
  { id: 'ai_agent', label: 'AI Agent Flow', description: 'LLM reasoning, classification, or extraction' },
  { id: 'sub_workflow', label: 'Sub-Workflow', description: 'Reusable modular flow invoked by other workflows' },
];

export type AiProviderId =
  | 'gemini'
  | 'openai'
  | 'anthropic'
  | 'groq'
  | 'mistral'
  | 'deepseek'
  | 'xai'
  | 'openrouter'
  | 'perplexity';

export const AI_MODEL_OPTIONS: {
  provider: AiProviderId;
  label: string;
  models: { id: string; label: string }[];
  requiresCredential: boolean;
}[] = [
  {
    provider: 'gemini',
    label: 'Google Gemini (Personal API key)',
    requiresCredential: true,
    models: [
      { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (Fast & Capable)' },
      { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite' },
    ],
  },
  {
    provider: 'openai',
    label: 'OpenAI',
    requiresCredential: true,
    models: [
      { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini' },
      { id: 'gpt-4.1', label: 'GPT-4.1' },
      { id: 'gpt-4o-mini', label: 'GPT-4o mini' },
      { id: 'gpt-4o', label: 'GPT-4o' },
      { id: 'o3-mini', label: 'o3-mini' },
    ],
  },
  {
    provider: 'anthropic',
    label: 'Anthropic Claude',
    requiresCredential: true,
    models: [
      { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4' },
      { id: 'claude-3-5-haiku-20241022', label: 'Claude 3.5 Haiku' },
    ],
  },
  {
    provider: 'deepseek',
    label: 'DeepSeek',
    requiresCredential: true,
    models: [
      { id: 'deepseek-chat', label: 'DeepSeek V3 (Chat)' },
      { id: 'deepseek-reasoner', label: 'DeepSeek R1 (Reasoner)' },
    ],
  },
  {
    provider: 'xai',
    label: 'xAI Grok',
    requiresCredential: true,
    models: [
      { id: 'grok-3-mini', label: 'Grok 3 Mini' },
      { id: 'grok-3', label: 'Grok 3' },
    ],
  },
  {
    provider: 'openrouter',
    label: 'OpenRouter (Personal Free)',
    requiresCredential: false,
    models: [{id:'openrouter/free',label:'OpenRouter Free Router'}],
  },
  {
    provider: 'groq',
    label: 'Groq',
    requiresCredential: true,
    models: [
      { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B Versatile' },
      { id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B Instant' },
      { id: 'mixtral-8x7b-32768', label: 'Mixtral 8x7B' },
    ],
  },
  {
    provider: 'mistral',
    label: 'Mistral AI',
    requiresCredential: true,
    models: [
      { id: 'mistral-small-latest', label: 'Mistral Small' },
      { id: 'mistral-large-latest', label: 'Mistral Large' },
    ],
  },
  {
    provider: 'perplexity',
    label: 'Perplexity Sonar',
    requiresCredential: true,
    models: [
      { id: 'sonar', label: 'Sonar (Web Search)' },
      { id: 'sonar-pro', label: 'Sonar Pro (Deep Search)' },
    ],
  },
];

export const NODE_CATALOG: NodeCatalogItem[] = [
  // TRIGGERS
  {
    type: 'manual_trigger',
    name: 'Manual Trigger',
    subtitle: 'Start workflow manually',
    description: 'Runs the workflow on demand when you click Test Workflow, with optional initial JSON items.',
    category: 'trigger',
    isTrigger: true,
    inputs: [],
    outputs: [{ id: 'main' }],
    defaultParams: {
      samplePayload: JSON.stringify(
        [{ triggeredBy: 'manual', timestamp: new Date().toISOString() }],
        null,
        2
      ),
    },
  },
  {
    type: 'webhook',
    name: 'Webhook',
    subtitle: 'Listen for HTTP events',
    description: 'Receives live HTTP POST or GET requests on a unique endpoint and starts the workflow.',
    category: 'trigger',
    isTrigger: true,
    inputs: [],
    outputs: [{ id: 'main' }],
    defaultParams: {
      hookId: 'order-events',
      method: 'POST',
      testBody: JSON.stringify(
        {
          orderId: 'ORD-4821',
          customer: 'Ada Lovelace',
          email: 'ada@analytical.io',
          amount: 249.5,
          currency: 'USD',
          priority: 'express',
        },
        null,
        2
      ),
    },
  },
  {
    type: 'schedule',
    name: 'Schedule Trigger',
    subtitle: 'Run on a recurring interval',
    description: 'Triggers execution automatically on a configured interval or cron schedule.',
    category: 'trigger',
    isTrigger: true,
    inputs: [],
    outputs: [{ id: 'main' }],
    defaultParams: {
      intervalValue: 15,
      intervalUnit: 'minutes',
      cronExpression: '*/15 * * * *',
    },
  },

  // AI MODELS
  {
    type: 'ai_text',
    name: 'AI Text / LLM Chain',
    subtitle: 'Gemini, OpenAI, Claude, DeepSeek, Grok',
    description: 'Generate summaries, replies, or structured JSON using Gemini, OpenAI, Claude, DeepSeek, xAI Grok, OpenRouter, Groq, Mistral, or Perplexity.',
    category: 'ai',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      provider: 'openrouter',
      model: 'openrouter/free',
      credentialId: '',
      systemPrompt: 'You are a concise automation assistant.',
      prompt: 'Summarize the key details of this record:\n{{ $json }}',
      outputFormat: 'text',
      outputField: 'aiResponse',
    },
  },
  {
    type: 'ai_classifier',
    name: 'AI Text Classifier',
    subtitle: 'Route by semantic intent',
    description: 'Uses an AI model to classify incoming text into Category A, Category B, or Other and routes to matching output ports.',
    category: 'ai',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [
      { id: 'cat_0', label: 'Cat 1' },
      { id: 'cat_1', label: 'Cat 2' },
      { id: 'other', label: 'Other' },
    ],
    defaultParams: {
      provider: 'openrouter',
      model: 'openrouter/free',
      credentialId: '',
      inputText: '{{ $json.message }}',
      category0: 'billing',
      category0Desc: 'Invoices, refunds, payment failures, pricing',
      category1: 'technical',
      category1Desc: 'Bugs, API errors, login issues, outages',
    },
  },
  {
    type: 'ai_extractor',
    name: 'AI Structured Extractor',
    subtitle: 'Extract typed JSON fields',
    description: 'Extracts clean structured JSON fields (names, emails, sentiment, urgency) from unstructured text.',
    category: 'ai',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      provider: 'openrouter',
      model: 'openrouter/free',
      credentialId: '',
      inputText: '{{ $json.body }}',
      schemaDescription: 'Extract: customerName (string), urgency (low|medium|high), actionItem (string)',
    },
  },

  // THIRD-PARTY PLATFORMS
  {
    type: 'github',
    name: 'GitHub',
    subtitle: 'Repos, issues & PRs',
    description: 'Fetch repository stats, list issues, list pull requests, or create GitHub issues.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      action: 'get_repo',
      owner: 'vitejs',
      repo: 'vite',
      title: 'Automated issue from A2U',
      body: '{{ $json.summary }}',
      credentialId: '',
    },
  },
  {
    type: 'slack',
    name: 'Slack',
    subtitle: 'Send channel messages',
    description: 'Post formatted messages via Slack Bot Token (chat.postMessage) or Incoming Webhook URL.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      action: 'send_message',
      channel: '#ops-alerts',
      webhookUrl: '',
      credentialId: '',
      message: 'New workflow update: {{ $json.name }}',
    },
  },
  {
    type: 'discord',
    name: 'Discord',
    subtitle: 'Send webhook notifications',
    description: 'Deliver rich messages to any Discord channel using a Discord Webhook URL.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      webhookUrl: '',
      username: 'A2U Bot',
      content: 'Event received: {{ $json.summary }}',
    },
  },
  {
    type: 'notion',
    name: 'Notion',
    subtitle: 'Query databases & pages',
    description: 'Search pages, query Notion databases, or create new database pages via Notion API.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      action: 'search',
      databaseId: '',
      title: '{{ $json.name }}',
      query: '',
      credentialId: '',
    },
  },
  {
    type: 'airtable',
    name: 'Airtable',
    subtitle: 'List or create records',
    description: 'Read records or insert new rows into any Airtable Base and Table.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      action: 'list_records',
      baseId: '',
      tableName: 'Leads',
      fieldsJson: '{ "Name": "{{ $json.name }}", "Email": "{{ $json.email }}" }',
      credentialId: '',
    },
  },
  ...GATEWAYS.map((gateway): NodeCatalogItem => ({
    type: PAYMENT_NODE_TYPES[gateway],
    name: `${GATEWAY_NAMES[gateway]} Payment`,
    subtitle: gateway === 'qpay' ? 'Create a standalone QR invoice' : 'Create a standalone payment link',
    description: `Request a standalone payment through your workspace’s ${GATEWAY_NAMES[gateway]} merchant connection.`,
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: { connectionId: '', amount: '', description: '', reference: '{{ $json.reference }}' },
  })),
  {
    type: 'custom_payment',
    name: 'Custom Payment',
    subtitle: 'Create a custom gateway checkout',
    description: 'Send a standalone payment checkout request to any custom HTTPS merchant payment connection configured in your workspace.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: { connectionId: '', amount: '', description: '', reference: '{{ $json.reference }}' },
  },
  {
    type: 'verify_payment',
    name: 'Verify Payment',
    subtitle: 'Verify payment with the gateway',
    description: 'Verify an account-owned workflow payment. PayPal captures approved orders during verification.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: { orderId: '{{ $json.checkout.id }}' },
  },
  {
    type: 'payment_received',
    name: 'Payment Received',
    subtitle: 'Verified live payment',
    description: 'Run when the gateway confirms your standalone live payment.',
    category: 'trigger',
    isTrigger: true,
    inputs: [],
    outputs: [{ id: 'main' }],
    defaultParams: { gateway: '' },
  },
  {
    type: 'test_payment_received',
    name: 'Test Payment Received',
    subtitle: 'Verified sandbox payment',
    description: 'Run when the gateway confirms your standalone sandbox payment.',
    category: 'trigger',
    isTrigger: true,
    inputs: [],
    outputs: [{ id: 'main' }],
    defaultParams: { gateway: '' },
  },
  ...GATEWAYS.map((gateway): NodeCatalogItem => ({
    type: CHECKOUT_NODE_TYPES[gateway],
    name: `${GATEWAY_NAMES[gateway]} Checkout`,
    subtitle: gateway === 'qpay' ? 'Create a plan QR invoice' : 'Create a hosted plan checkout',
    description: `Create an A2U plan checkout for the signed-in account using ${GATEWAY_NAMES[gateway]}.`,
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: { planId: '' },
  })),
  {
    type: 'payment_checkout',
    name: 'Payment Checkout',
    subtitle: 'Create a plan checkout or QR invoice',
    description: 'Create an A2U plan checkout with an existing gateway selection.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: { planId: '', gateway: '' },
  },
  {
    type: 'payment_status',
    name: 'Payment Status',
    subtitle: 'Read a checkout receipt',
    description: 'Read the verified status of an A2U checkout owned by the workflow account.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: { orderId: '{{ $json.checkout.id }}' },
  },
  {
    type: 'stripe',
    name: 'Stripe',
    subtitle: 'Customers, payments & invoices',
    description: 'Query Stripe customers, payment intents, or invoices using your Stripe Secret Key.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      action: 'list_customers',
      limit: 10,
      email: '{{ $json.email }}',
      name: '{{ $json.name }}',
      credentialId: '',
    },
  },
  {
    type: 'hubspot',
    name: 'HubSpot CRM',
    subtitle: 'Contacts & deals',
    description: 'List or create HubSpot CRM contacts and fetch deals via Private App token.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      action: 'list_contacts',
      email: '{{ $json.email }}',
      firstName: '{{ $json.name }}',
      credentialId: '',
    },
  },
  {
    type: 'linear',
    name: 'Linear',
    subtitle: 'List or create issues',
    description: 'Query Linear GraphQL issues or create engineering tickets from workflows.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      action: 'list_issues',
      teamId: '',
      title: '{{ $json.title }}',
      description: '{{ $json.description }}',
      credentialId: '',
    },
  },
  {
    type: 'telegram',
    name: 'Telegram',
    subtitle: 'Bot DMs, groups & channels',
    description: 'Notify users directly on your Telegram Bot (without a group or channel) or send to a specific chat/channel.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      action: 'send_message',
      targetMode: 'bot_dm_latest',
      chatId: '',
      parseMode: 'plain',
      silent: false,
      text: 'Alert: {{ $json.message }}',
      credentialId: '',
    },
  },
  {
    type: 'sendgrid',
    name: 'SendGrid Email',
    subtitle: 'Send transactional email',
    description: 'Deliver transactional emails through SendGrid v3 Mail Send API.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      fromEmail: 'notifications@example.com',
      toEmail: '{{ $json.email }}',
      subject: 'Update: {{ $json.title }}',
      bodyText: '{{ $json.aiResponse }}',
      credentialId: '',
    },
  },
  {
    type: 'google_sheets',
    name: 'Google Sheets',
    subtitle: 'Read or append spreadsheet rows',
    description: 'Read ranges or append rows to a Google Sheet via Sheets v4 API with OAuth Bearer token.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      action: 'read_range',
      spreadsheetId: '',
      range: 'Sheet1!A1:E20',
      valuesJson: '[["{{ $json.name }}", "{{ $json.email }}"]]',
      credentialId: '',
    },
  },
  {
    type: 'shopify',
    name: 'Shopify',
    subtitle: 'Orders & products',
    description: 'Fetch recent Shopify store orders or products using your Admin API access token.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      action: 'list_orders',
      storeDomain: 'your-store.myshopify.com',
      limit: 10,
      credentialId: '',
    },
  },
  {
    type: 'whatsapp',
    name: 'WhatsApp Business',
    subtitle: 'Cloud API text & templates',
    description: 'Send direct WhatsApp text or template messages to customers via Meta WhatsApp Cloud API.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      action: 'send_text',
      phoneNumberId: '',
      toPhone: '{{ $json.phone }}',
      bodyText: 'Update from A2U: {{ $json.message }}',
      templateName: 'hello_world',
      languageCode: 'en_US',
      credentialId: '',
    },
  },
  {
    type: 'microsoft_teams',
    name: 'Microsoft Teams',
    subtitle: 'Channel bot & webhook alerts',
    description: 'Post formatted cards and incident updates to Microsoft Teams channels via Incoming Webhook.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      webhookUrl: '',
      title: 'A2U Workflow Notification',
      message: '{{ $json.summary }}',
      themeColor: '2563EB',
    },
  },
  {
    type: 'resend',
    name: 'Resend Email',
    subtitle: 'Developer email API',
    description: 'Send transactional HTML or plain-text emails through Resend REST API.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      fromEmail: 'A2U Alerts <onboarding@resend.dev>',
      toEmail: '{{ $json.email }}',
      subject: 'Update: {{ $json.title }}',
      htmlBody: '<p>{{ $json.aiResponse }}</p>',
      credentialId: '',
    },
  },
  {
    type: 'twilio',
    name: 'Twilio SMS',
    subtitle: 'Programmable SMS alerts',
    description: 'Dispatch SMS notifications to any phone number using your Twilio Account SID and Auth Token.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      accountSid: '',
      fromPhone: '',
      toPhone: '{{ $json.phone }}',
      body: 'Alert: {{ $json.message }}',
      credentialId: '',
    },
  },
  {
    type: 'gitlab',
    name: 'GitLab',
    subtitle: 'Projects, issues & MRs',
    description: 'Inspect GitLab projects, list merge requests, list issues, or open new issues via API v4.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      action: 'get_project',
      baseUrl: 'https://gitlab.com',
      projectPath: 'gitlab-org/gitlab',
      title: 'Automated issue from A2U',
      description: '{{ $json.summary }}',
      credentialId: '',
    },
  },
  {
    type: 'jira',
    name: 'Jira Cloud',
    subtitle: 'JQL search & create issues',
    description: 'Query Jira issues with JQL or create project tickets via Atlassian Jira Cloud REST API v3.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      action: 'search_issues',
      domain: 'your-team.atlassian.net',
      jql: 'ORDER BY updated DESC',
      projectKey: 'OPS',
      issueType: 'Task',
      summary: '{{ $json.title }}',
      description: '{{ $json.description }}',
      credentialId: '',
    },
  },
  {
    type: 'asana',
    name: 'Asana',
    subtitle: 'Tasks & project boards',
    description: 'List project tasks or create assigned Asana tasks using your Personal Access Token.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      action: 'list_tasks',
      projectId: '',
      name: '{{ $json.title }}',
      notes: '{{ $json.description }}',
      credentialId: '',
    },
  },
  {
    type: 'trello',
    name: 'Trello',
    subtitle: 'Lists & Kanban cards',
    description: 'Read cards on a Trello list or create new Kanban cards via Trello REST API.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      action: 'list_cards',
      listId: '',
      name: '{{ $json.title }}',
      desc: '{{ $json.description }}',
      credentialId: '',
    },
  },
  {
    type: 'zendesk',
    name: 'Zendesk Support',
    subtitle: 'Tickets & customer ops',
    description: 'List recent Zendesk support tickets or file new customer escalations via Zendesk v2 API.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      action: 'list_tickets',
      subdomain: 'your-company',
      subject: '{{ $json.subject }}',
      comment: '{{ $json.message }}',
      priority: 'normal',
      credentialId: '',
    },
  },
  {
    type: 'bluesky',
    name: 'Bluesky',
    subtitle: 'AT Protocol posts & feeds',
    description: 'Publish posts with link cards, fetch profiles, or read author feeds via Bluesky AT Protocol HTTP API (free, instant App Password access).',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      action: 'create_post',
      pdsUrl: 'https://bsky.social',
      handle: '',
      text: '{{ $json.text }}',
      linkUrl: '',
      langs: 'en',
      limit: 10,
      credentialId: '',
    },
  },
  {
    type: 'youtube',
    name: 'YouTube',
    subtitle: 'YouTube Data API v3',
    description: 'Fetch channels, search videos, post comments, or update video metadata using YouTube Data API v3.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      action: 'list_channel',
      channelId: '',
      videoId: '',
      query: '',
      title: '{{ $json.title }}',
      description: '{{ $json.description }}',
      commentText: '{{ $json.comment }}',
      privacyStatus: 'public',
      maxResults: 10,
      credentialId: '',
    },
  },
  {
    type: 'instagram',
    name: 'Instagram',
    subtitle: 'Instagram Graph API',
    description: 'Publish image or Reels posts via 2-step media container publishing, list media, or inspect Business/Creator account metrics.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      action: 'list_media',
      igUserId: '',
      mediaType: 'IMAGE',
      mediaUrl: '{{ $json.mediaUrl }}',
      caption: '{{ $json.caption }}',
      limit: 10,
      credentialId: '',
    },
  },
  {
    type: 'facebook',
    name: 'Facebook Pages',
    subtitle: 'Facebook Pages API',
    description: 'Publish feed updates, upload photos by URL, or list posts on a Facebook Page via Meta Graph API.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      action: 'create_post',
      pageId: '',
      message: '{{ $json.message }}',
      linkUrl: '',
      imageUrl: '',
      limit: 10,
      credentialId: '',
    },
  },
  {
    type: 'threads',
    name: 'Threads',
    subtitle: 'Meta Threads API',
    description: 'Publish text or image Threads posts, list recent profile threads, or read profile info via Meta Threads API.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      action: 'create_post',
      threadsUserId: 'me',
      mediaType: 'TEXT',
      text: '{{ $json.text }}',
      imageUrl: '',
      limit: 10,
      credentialId: '',
    },
  },
  {
    type: 'tiktok',
    name: 'TikTok',
    subtitle: 'Content Posting API',
    description: 'Publish videos from a public URL, poll publish status, or fetch creator profile details via TikTok Open API v2.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      action: 'get_user_info',
      title: '{{ $json.title }}',
      videoUrl: '{{ $json.videoUrl }}',
      privacyLevel: 'SELF_ONLY',
      publishId: '',
      credentialId: '',
    },
  },
  {
    type: 'linkedin',
    name: 'LinkedIn',
    subtitle: 'LinkedIn REST API',
    description: 'Share member or company page posts and inspect authenticated user profile info via LinkedIn REST API.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      action: 'create_post',
      authorUrn: 'urn:li:person:',
      text: '{{ $json.text }}',
      linkUrl: '',
      articleTitle: '',
      visibility: 'PUBLIC',
      credentialId: '',
    },
  },
  {
    type: 'x_twitter',
    name: 'X (Twitter)',
    subtitle: 'X API v2',
    description: 'Publish posts, search recent posts, or inspect your authenticated profile using X API v2.',
    category: 'integration',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      action: 'create_post',
      text: '{{ $json.text }}',
      replyToTweetId: '',
      query: '',
      maxResults: 10,
      credentialId: '',
    },
  },

  // NETWORK
  {
    type: 'http_request',
    name: 'HTTP Request',
    subtitle: 'Call any REST API',
    description: 'Send GET, POST, PUT, PATCH, or DELETE requests to external APIs with expression support.',
    category: 'network',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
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
    type: 'slack_webhook',
    name: 'Webhook Notify (Legacy)',
    subtitle: 'Post alert message',
    description: 'Formats and dispatches a structured message payload to an incoming webhook.',
    category: 'network',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      webhookUrl: '',
      channel: '#ops-alerts',
      message: 'Workflow event processed for {{ $json.name }}',
    },
  },

  // TRANSFORM
  {
    type: 'set_fields',
    name: 'Edit Fields (Set)',
    subtitle: 'Map or add JSON fields',
    description: 'Assign new values or map incoming expressions into clean output fields.',
    category: 'transform',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      keepOnlySet: false,
      assignments: [
        { id: 'f1', name: 'processedAt', type: 'string', value: '{{ $now }}' },
      ],
    },
  },
  {
    type: 'code',
    name: 'Code',
    subtitle: 'Run custom JavaScript',
    description: 'Transform, enrich, or compute over workflow items using standard JavaScript.',
    category: 'transform',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      jsCode: `// Loop over input items and return modified items\nreturn items.map((item) => ({\n  json: {\n    ...item.json,\n    processed: true,\n    summary: item.json.name ? String(item.json.name).toUpperCase() : 'ITEM'\n  }\n}));`,
    },
  },
  {
    type: 'split_out',
    name: 'Split Out',
    subtitle: 'Expand array into items',
    description: 'Breaks an array property on incoming JSON into separate workflow items.',
    category: 'transform',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      fieldToSplitOut: 'data',
    },
  },
  {
    type: 'aggregate',
    name: 'Aggregate',
    subtitle: 'Combine items into a list',
    description: 'Collects all incoming items into a single item containing an array.',
    category: 'transform',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      destinationField: 'records',
    },
  },

  // FLOW
  {
    type: 'if',
    name: 'IF',
    subtitle: 'Branch on condition',
    description: 'Routes items to True or False output handles based on a comparison rule.',
    category: 'flow',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [
      { id: 'true', label: 'true' },
      { id: 'false', label: 'false' },
    ],
    defaultParams: {
      leftValue: '{{ $json.id }}',
      operator: 'lte',
      rightValue: '5',
    },
  },
  {
    type: 'switch',
    name: 'Switch',
    subtitle: 'Route across multiple paths',
    description: 'Evaluates an expression against multiple cases and routes matching items.',
    category: 'flow',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [
      { id: 'route_0', label: 'Case 1' },
      { id: 'route_1', label: 'Case 2' },
      { id: 'fallback', label: 'Fallback' },
    ],
    defaultParams: {
      expression: '{{ $json.priority }}',
      case0Value: 'express',
      case1Value: 'standard',
    },
  },
  {
    type: 'filter',
    name: 'Filter',
    subtitle: 'Drop non-matching items',
    description: 'Passes through only items that satisfy the specified condition.',
    category: 'flow',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      leftValue: '{{ $json.email }}',
      operator: 'not_empty',
      rightValue: '',
    },
  },
  {
    type: 'merge',
    name: 'Merge',
    subtitle: 'Join two branches',
    description: 'Combines items arriving from Input 1 and Input 2 into a single stream.',
    category: 'flow',
    isTrigger: false,
    inputs: [
      { id: 'input_1', label: 'In 1' },
      { id: 'input_2', label: 'In 2' },
    ],
    outputs: [{ id: 'main' }],
    defaultParams: {
      mode: 'append',
    },
  },
  {
    type: 'wait',
    name: 'Wait',
    subtitle: 'Pause before continuing',
    description: 'Delays workflow execution for a specified duration in milliseconds.',
    category: 'flow',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      durationMs: 600,
    },
  },
  {
    type: 'loop_batches',
    name: 'Loop Over Items',
    subtitle: 'Split items into batches',
    description: 'Chunks incoming items into fixed batch sizes for controlled iteration and downstream batch summaries.',
    category: 'flow',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [
      { id: 'batch', label: 'batch' },
      { id: 'done', label: 'done' },
    ],
    defaultParams: {
      batchSize: 5,
      includeBatchMeta: true,
    },
  },
  {
    type: 'parallel_fork',
    name: 'Parallel Fork',
    subtitle: 'Fan out into two branches',
    description: 'Clones incoming items simultaneously across Branch A and Branch B for parallel processing.',
    category: 'flow',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [
      { id: 'branch_a', label: 'Branch A' },
      { id: 'branch_b', label: 'Branch B' },
    ],
    defaultParams: {
      tagBranchName: true,
    },
  },
  {
    type: 'error_branch',
    name: 'Try / Error Guard',
    subtitle: 'Validate & catch bad items',
    description: 'Validates required fields or expression checks on each item and routes failures cleanly to an Error branch.',
    category: 'flow',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [
      { id: 'success', label: 'valid' },
      { id: 'error', label: 'error' },
    ],
    defaultParams: {
      requiredFields: 'id, email',
      fallbackMessage: 'Missing required fields',
    },
  },
  {
    type: 'sub_workflow',
    name: 'Execute Sub-Workflow',
    subtitle: 'Invoke another saved flow',
    description: 'Calls another workflow in your workspace as a reusable sub-flow and returns its output items.',
    category: 'flow',
    isTrigger: false,
    inputs: [{ id: 'main' }],
    outputs: [{ id: 'main' }],
    defaultParams: {
      targetWorkflowId: '',
    },
  },

  // UTILITY
  {
    type: 'sticky_note',
    name: 'Sticky Note',
    subtitle: 'Canvas documentation',
    description: 'Add notes and section labels directly onto the workflow canvas.',
    category: 'utility',
    isTrigger: false,
    inputs: [],
    outputs: [],
    defaultParams: {
      content: 'Document this stage of your workflow here.',
      color: 'amber',
      width: 260,
      height: 130,
    },
  },
];

export const NODE_CATALOG_MAP: Record<NodeTypeId, NodeCatalogItem> = NODE_CATALOG.reduce(
  (acc, item) => {
    acc[item.type] = item;
    return acc;
  },
  {} as Record<NodeTypeId, NodeCatalogItem>
);

export function getNodeSubtitleSummary(type: NodeTypeId, params: Record<string, unknown>): string {
  switch (type) {
    case 'ai_text':
      return `${String(params.provider || 'gemini')} · ${String(params.model || 'gemini-4-hydrogen')}`;
    case 'ai_classifier':
      return `${String(params.category0 || 'Cat 1')} / ${String(params.category1 || 'Cat 2')}`;
    case 'ai_extractor':
      return `Extract · ${String(params.model || 'gemini-4-hydrogen')}`;
    case 'github':
      return `${String(params.action || 'get_repo').replace('_', ' ')} · ${String(params.owner || '')}/${String(params.repo || '')}`;
    case 'slack':
      return `${String(params.action || 'send_message').replace('_', ' ')} · ${String(params.channel || '#general')}`;
    case 'discord':
      return `Post · ${String(params.username || 'Discord Bot')}`;
    case 'notion':
      return `Notion · ${String(params.action || 'search').replace('_', ' ')}`;
    case 'airtable':
      return `Airtable · ${String(params.tableName || 'Table')}`;
    case 'stripe':
      return `Stripe · ${String(params.action || 'list_customers').replace('_', ' ')}`;
    case 'hubspot':
      return `HubSpot · ${String(params.action || 'list_contacts').replace('_', ' ')}`;
    case 'linear':
      return `Linear · ${String(params.action || 'list_issues').replace('_', ' ')}`;
    case 'telegram': {
      const mode = String(params.targetMode || (params.chatId ? 'specific_chat' : 'bot_dm_latest'));
      if (params.action === 'get_updates') return 'Telegram · Get updates';
      if (mode === 'bot_dm_latest') return 'Telegram · Bot DM (auto)';
      if (mode === 'bot_dm_all') return 'Telegram · All Bot DMs';
      return `Telegram · ${String(params.chatId || 'Bot API')}`;
    }
    case 'sendgrid':
      return `SendGrid · ${String(params.toEmail || 'Email')}`;
    case 'google_sheets':
      return `Sheets · ${String(params.range || 'Sheet1')}`;
    case 'shopify':
      return `Shopify · ${String(params.action || 'list_orders').replace('_', ' ')}`;
    case 'whatsapp':
      return `WhatsApp · ${String(params.toPhone || 'Cloud API')}`;
    case 'microsoft_teams':
      return `Teams · ${String(params.title || 'Webhook Bot')}`;
    case 'resend':
      return `Resend · ${String(params.toEmail || 'Email')}`;
    case 'twilio':
      return `Twilio SMS · ${String(params.toPhone || 'SMS')}`;
    case 'gitlab':
      return `GitLab · ${String(params.projectPath || 'Project')}`;
    case 'jira':
      return `Jira · ${String(params.action || 'search_issues').replace('_', ' ')}`;
    case 'asana':
      return `Asana · ${String(params.action || 'list_tasks').replace('_', ' ')}`;
    case 'trello':
      return `Trello · ${String(params.action || 'list_cards').replace('_', ' ')}`;
    case 'zendesk':
      return `Zendesk · ${String(params.subdomain || 'Tickets')}`;
    case 'bluesky':
      return `Bluesky · ${String(params.action || 'create_post').replace('_', ' ')}`;
    case 'youtube':
      return `YouTube · ${String(params.action || 'list_channel').replace('_', ' ')}`;
    case 'instagram':
      return `Instagram · ${String(params.action || 'list_media').replace('_', ' ')}`;
    case 'facebook':
      return `Facebook · ${String(params.action || 'create_post').replace('_', ' ')}`;
    case 'threads':
      return `Threads · ${String(params.action || 'create_post').replace('_', ' ')}`;
    case 'tiktok':
      return `TikTok · ${String(params.action || 'get_user_info').replace('_', ' ')}`;
    case 'linkedin':
      return `LinkedIn · ${String(params.action || 'create_post').replace('_', ' ')}`;
    case 'x_twitter':
      return `X · ${String(params.action || 'create_post').replace('_', ' ')}`;
    case 'http_request': {
      const method = String(params.method || 'GET');
      const rawUrl = String(params.url || '');
      try {
        const clean = rawUrl.replace(/\{\{.*?\}\}/g, 'expr');
        const u = new URL(clean);
        return `${method} · ${u.hostname}`;
      } catch {
        return `${method} · ${rawUrl.slice(0, 26) || 'Configure URL'}`;
      }
    }
    case 'webhook':
      return `${String(params.method || 'POST')} · /webhook/${String(params.hookId || 'hook')}`;
    case 'schedule':
      return `Every ${String(params.intervalValue || 15)} ${String(params.intervalUnit || 'minutes')}`;
    case 'if':
      return `${String(params.leftValue || '').slice(0, 16)} ${String(params.operator || 'equals')} ${String(params.rightValue || '')}`.trim();
    case 'switch':
      return `On ${String(params.expression || '$json')}`;
    case 'filter':
      return `${String(params.leftValue || '').slice(0, 18)} · ${String(params.operator || 'not_empty')}`;
    case 'set_fields': {
      const list = Array.isArray(params.assignments) ? params.assignments : [];
      return `${list.length} field${list.length === 1 ? '' : 's'} mapped`;
    }
    case 'code':
      return 'JavaScript transform';
    case 'split_out':
      return `Split: ${String(params.fieldToSplitOut || 'data')}`;
    case 'aggregate':
      return `Into: ${String(params.destinationField || 'records')}`;
    case 'wait':
      return `Delay ${Number(params.durationMs || 500)} ms`;
    case 'merge':
      return `Mode: ${String(params.mode || 'append')}`;
    case 'loop_batches':
      return `Batch size ${Number(params.batchSize || 5)}`;
    case 'parallel_fork':
      return 'Fan out · Branch A / B';
    case 'error_branch':
      return `Require: ${String(params.requiredFields || 'id')}`;
    case 'sub_workflow':
      return params.targetWorkflowId ? 'Linked sub-workflow' : 'Select sub-workflow';
    case 'slack_webhook':
      return `Channel ${String(params.channel || '#general')}`;
    default:
      return NODE_CATALOG_MAP[type]?.subtitle || '';
  }
}
