import { NODE_CATALOG_MAP } from './nodeCatalog.ts';
import type { NodeTypeId } from '../types/workflow.ts';

export interface NodeDocumentation {
  title: string;
  overview: string;
  steps: string[];
  credentialsNote?: string;
  expressions: string[];
  constraints?: string[];
}

const CUSTOM_DOCS: Partial<Record<NodeTypeId, NodeDocumentation>> = {
  manual_trigger: {
    title: 'Manual Trigger Guide',
    overview: 'Starts execution on demand when you test inside the editor or click Test Workflow.',
    steps: [
      'Provide a JSON array or object in Sample JSON Payload to simulate realistic upstream fields.',
      'Click "Test step" in the top bar to inject those items directly into downstream nodes.',
      'Reference sample keys in later steps with {{ $json.yourField }}.',
    ],
    expressions: ['{{ $json }}', '{{ $json.triggeredBy }}', '{{ $now }}'],
    constraints: ['Sample payload must be valid JSON.', 'Manual triggers do not run in background schedules.'],
  },
  webhook: {
    title: 'Webhook Trigger Guide',
    overview: 'Exposes a live HTTP endpoint on A2U that triggers your workflow whenever external services send requests.',
    steps: [
      'Set a unique Hook Path Slug and choose POST or GET.',
      'Copy the Live Webhook URL and configure it inside your external app or payment provider.',
      'Use "Test Body" and click "Send Test & Capture" to inspect sample payloads before publishing.',
      'Publish the workflow so incoming production requests execute automatically.',
    ],
    expressions: ['{{ $json.orderId }}', '{{ $json.email }}', '{{ $json.amount }}'],
    constraints: ['Always publish the workflow for continuous live webhook listening.'],
  },
  schedule: {
    title: 'Schedule Trigger Guide',
    overview: 'Runs your workflow automatically on a repeating minute, hour, or daily interval on the server.',
    steps: [
      'Choose an interval value and unit (seconds, minutes, hours, or days).',
      'Connect downstream nodes that fetch records, aggregate reports, or send alerts.',
      'Publish the workflow to keep the server scheduler active even after closing your browser.',
    ],
    expressions: ['{{ $json.triggeredAt }}', '{{ $now }}'],
    constraints: ['Minimum allowed polling interval depends on your active usage plan.'],
  },
  ai_text: {
    title: 'AI Text / LLM Chain Guide',
    overview: 'Generates summaries, customer replies, or JSON objects using Gemini or third-party AI providers.',
    steps: [
      'Select an AI Provider and Model (Built-in Gemini works automatically without extra keys).',
      'Enter a System Prompt defining tone, output structure, or domain constraints.',
      'Compose the User Prompt using {{ $json.* }} fields from the Input pane.',
      'Choose Output Format (Text or JSON Object) and set Output Field Name.',
    ],
    credentialsNote: 'Built-in Gemini uses workspace configuration; OpenAI, Claude, DeepSeek, Grok, and others require a matching credential.',
    expressions: ['{{ $json.aiResponse }}', '{{ $json.message }}'],
    constraints: ['When Output Format is json, instruct the model to return valid JSON keys only.'],
  },
  ai_classifier: {
    title: 'AI Text Classifier Guide',
    overview: 'Evaluates incoming text and routes each item cleanly to Cat 1, Cat 2, or Other output ports.',
    steps: [
      'Select your AI provider, model, and Input Text Expression (e.g. {{ $json.message }}).',
      'Name Category 1 and Category 2 and add clear keyword descriptions for each.',
      'Connect downstream actions to the Cat 1, Cat 2, and Other ports on the canvas.',
    ],
    credentialsNote: 'Uses workspace Gemini by default, or attach an external LLM credential.',
    expressions: ['{{ $json.message }}', '{{ $json.classification }}'],
  },
  ai_extractor: {
    title: 'AI Structured Extractor Guide',
    overview: 'Parses messy emails, support messages, or webhook text into typed JSON attributes.',
    steps: [
      'Point Input Text Expression to the raw text field from your upstream node.',
      'List desired JSON field names and types in Schema Instructions.',
      'Click "Test step" to confirm extracted keys appear cleanly in the Output table.',
    ],
    expressions: ['{{ $json.body }}', '{{ $json.extracted }}'],
  },
  qpay_payment: {
    title: 'QPay Merchant Payment Guide',
    overview: 'Generates a real or sandbox QPay QR invoice from your workspace merchant connection.',
    steps: [
      'Select a configured QPay merchant connection (add one via Credentials & Platform Connections).',
      'Bind Amount (MNT) to a positive numeric value or {{ $json.amount }}.',
      'Enter a concise Payment Description (up to 64 characters) — avoid raw JSON expressions.',
      'Set Unique Payment Reference (e.g. order-1001 or {{ $json.reference }}) for idempotency.',
      'Connect Verify Payment after checkout to inspect confirmation and settlement status.',
    ],
    credentialsNote: 'Requires a QPay Merchant connection configured in Credentials & Platform Connections.',
    expressions: ['{{ $json.amount }}', '{{ $json.checkout.id }}', '{{ $json.checkout.qrImage }}'],
    constraints: [
      'Description must be 1 to 64 characters.',
      'Reference allows only letters, numbers, periods (.), underscores (_), colons (:), or hyphens (-).',
    ],
  },
  stripe_payment: {
    title: 'Stripe Merchant Payment Guide',
    overview: 'Creates a hosted Stripe Checkout session using your workspace Stripe merchant connection.',
    steps: [
      'Choose your Stripe Test or Live merchant connection.',
      'Pass Amount (USD) cleanly using a number or {{ $json.amount }}.',
      'Provide Description and Unique Payment Reference for idempotent retries.',
      'Read the hosted URL from {{ $json.checkout.paymentUrl }} in downstream notification nodes.',
    ],
    credentialsNote: 'Requires Stripe Secret Key + Publishable Key saved under Workspace Payment Connections.',
    expressions: ['{{ $json.amount }}', '{{ $json.checkout.paymentUrl }}', '{{ $json.checkout.id }}'],
    constraints: ['Reference allows letters, numbers, periods, underscores, colons, or hyphens.'],
  },
  paypal_payment: {
    title: 'PayPal Merchant Payment Guide',
    overview: 'Creates an interactive PayPal order link and captures payment upon verification.',
    steps: [
      'Select your PayPal Sandbox or Live connection.',
      'Map Amount (USD), Description (max 64 chars), and Unique Payment Reference.',
      'Send {{ $json.checkout.paymentUrl }} to the payer, then use Verify Payment to capture approved orders.',
    ],
    credentialsNote: 'Requires PayPal Client ID and Client Secret in Workspace Payment Connections.',
    expressions: ['{{ $json.checkout.paymentUrl }}', '{{ $json.checkout.id }}'],
  },
  hipay_payment: {
    title: 'HiPay Merchant Payment Guide',
    overview: 'Creates a hosted HiPay MNT checkout invoice via your merchant credentials.',
    steps: [
      'Select your HiPay merchant connection under Credentials & Platform Connections.',
      'Provide Amount (MNT), Description, and Unique Payment Reference.',
      'Verify completion downstream with Verify Payment or Payment Received trigger.',
    ],
    credentialsNote: 'Requires HiPay Entity ID, Token, and Checkout URL.',
    expressions: ['{{ $json.amount }}', '{{ $json.checkout.paymentUrl }}'],
  },
  custom_payment: {
    title: 'Custom Payment Gateway Guide',
    overview: 'Submits checkout payloads to any custom HTTPS merchant API registered in your workspace.',
    steps: [
      'Open Credentials & Platform Connections and click "Add custom payment".',
      'Set your Custom Checkout HTTPS Endpoint, optional Verify URL, Currency (USD/MNT), Auth Header, and API Key.',
      'Return to this node, select your Custom connection, and bind Amount, Description, and Reference.',
      'Run "Test step" to inspect the returned checkout ID, payment URL, or QR payload.',
    ],
    credentialsNote: 'Uses encrypted custom API keys stored server-side. Only public HTTPS endpoints are permitted.',
    expressions: ['{{ $json.amount }}', '{{ $json.reference }}', '{{ $json.checkout.paymentUrl }}'],
    constraints: [
      'Endpoint URL must use HTTPS (private/localhost addresses are blocked).',
      'Reference allows only letters, numbers, periods, underscores, colons, or hyphens.',
    ],
  },
  verify_payment: {
    title: 'Verify Payment Guide',
    overview: 'Queries the payment gateway to confirm whether an existing checkout order is paid or pending.',
    steps: [
      'Bind Checkout Order ID to {{ $json.checkout.id }} from an upstream Payment node.',
      'Click "Test step" to inspect the returned payment object and status ("paid" or "pending").',
      'Use an IF node afterwards checking {{ $json.payment.status }} equals "paid" before fulfillment.',
    ],
    expressions: ['{{ $json.checkout.id }}', '{{ $json.payment.status }}', '{{ $json.payment.amount }}'],
  },
  payment_status: {
    title: 'Payment Status Guide',
    overview: 'Reads the latest saved status and metadata for an A2U checkout or workflow payment receipt.',
    steps: [
      'Enter or bind Checkout Order ID ({{ $json.checkout.id }}).',
      'Inspect output fields including status, gateway, mode, and amount.',
    ],
    expressions: ['{{ $json.checkout.id }}', '{{ $json.payment.status }}'],
  },
  payment_received: {
    title: 'Payment Received Trigger Guide',
    overview: 'Fires automatically when a live merchant payment transitions to verified paid status.',
    steps: [
      'Filter by gateway or leave "All gateways" selected to react to any verified payment.',
      'Optionally narrow to a specific Workspace Merchant Connection.',
      'Publish the workflow so incoming payment confirmations trigger downstream fulfillment.',
    ],
    expressions: ['{{ $json.payment.id }}', '{{ $json.payment.amount }}', '{{ $json.payment.reference }}'],
  },
  test_payment_received: {
    title: 'Test Payment Received Guide',
    overview: 'Fires when a sandbox/test merchant payment completes verification.',
    steps: [
      'Pick a gateway and optional test merchant connection filter.',
      'Publish or run test checkouts to verify fulfillment branches safely before going live.',
    ],
    expressions: ['{{ $json.payment.id }}', '{{ $json.payment.mode }}'],
  },
  http_request: {
    title: 'HTTP Request Guide',
    overview: 'Calls any external REST or GraphQL API using GET, POST, PUT, PATCH, or DELETE.',
    steps: [
      'Choose HTTP Method and enter the target URL (expressions like {{ $json.id }} are supported).',
      'Attach a saved Credential for automatic Bearer, Custom Header, or Basic Auth injection.',
      'Add optional Query Parameters, Custom Headers, or JSON Body.',
      'Enable "Split JSON array responses" to iterate over API arrays automatically.',
    ],
    credentialsNote: 'Select any saved Bearer, Header, or Basic credential from Credentials.',
    expressions: ['{{ $json.id }}', '{{ $json.data }}'],
  },
  telegram: {
    title: 'Telegram Bot Guide',
    overview: 'Sends notifications directly to your Telegram Bot subscribers, groups, or channels.',
    steps: [
      'Select a Telegram Bot Token credential saved from @BotFather.',
      'Choose Bot DM (Auto-detect latest subscriber) or enter a specific Chat / Channel ID.',
      'Click "Detect Bot & Chats" to discover active chat IDs without manual lookup.',
      'Compose Message Text using {{ $json.* }} expressions.',
    ],
    credentialsNote: 'Requires a Telegram Bot Token saved as a Bearer Token credential.',
    expressions: ['{{ $json.message }}', '{{ $json.summary }}'],
  },
  set_fields: {
    title: 'Edit Fields (Set) Guide',
    overview: 'Adds, renames, or reshapes fields on each incoming JSON item.',
    steps: [
      'Toggle "Keep Only Set Fields" if you want a strict clean payload.',
      'Click Add Field, give it a key name, choose its type (String, Number, Boolean), and bind a value or {{ $json.* }} expression.',
    ],
    expressions: ['{{ $json.name }}', '{{ $now }}'],
  },
  code: {
    title: 'Code (JavaScript) Guide',
    overview: 'Runs custom synchronous JavaScript over incoming items.',
    steps: [
      'Read incoming array via the `items` variable where each entry has `item.json`.',
      'Return an array of `{ json: { ... } }` objects (or plain objects).',
      'Use "Test step" to verify transformed output shapes.',
    ],
    expressions: ['items.map((item) => ({ json: { ...item.json } }))'],
    constraints: ['Avoid external Node imports; standard JS array/object/JSON APIs are available.'],
  },
  if: {
    title: 'IF Branch Guide',
    overview: 'Splits workflow execution into True and False ports based on a rule.',
    steps: [
      'Bind Value 1 to an upstream field expression (e.g. {{ $json.amount }}).',
      'Select comparison operator (equals, greater than, contains, not empty, regex).',
      'Set Value 2 and wire downstream nodes to both True and False handles.',
    ],
    expressions: ['{{ $json.status }}', '{{ $json.amount }}'],
  },
  switch: {
    title: 'Switch Router Guide',
    overview: 'Routes items across Case 1, Case 2, or Fallback paths by matching one expression value.',
    steps: [
      'Set Expression to Evaluate (e.g. {{ $json.priority }}).',
      'Enter Case 1 and Case 2 match values.',
      'Connect each output handle to its dedicated branch.',
    ],
    expressions: ['{{ $json.priority }}', '{{ $json.type }}'],
  },
  filter: {
    title: 'Filter Guide',
    overview: 'Passes matching items forward and drops all non-matching items silently.',
    steps: [
      'Bind Value 1 to the field you want to inspect.',
      'Choose a comparison condition and Value 2 (if required).',
      'Verify filtered count inside the Output wing.',
    ],
    expressions: ['{{ $json.email }}', '{{ $json.daysOverdue }}'],
  },
  merge: {
    title: 'Merge Branches Guide',
    overview: 'Combines items arriving from Input 1 and Input 2 back into one continuous stream.',
    steps: [
      'Wire two upstream branches into In 1 and In 2 handles on the canvas.',
      'Pick Append (concatenate), Merge By Index, or Keep In 1 Only.',
    ],
    expressions: ['{{ $json }}'],
  },
  split_out: {
    title: 'Split Out Guide',
    overview: 'Expands an array property inside one item into individual downstream items.',
    steps: [
      'Enter the property name or nested path holding your array (e.g. data or line_items).',
      'Downstream nodes will execute once per element.',
    ],
    expressions: ['data', 'items'],
  },
  aggregate: {
    title: 'Aggregate Guide',
    overview: 'Combines multiple incoming items into a single wrapper item containing an array.',
    steps: [
      'Specify Destination Array Field (default: records).',
      'Connect AI summary or batch email nodes afterward to process the full list once.',
    ],
    expressions: ['{{ $json.records }}'],
  },
  loop_batches: {
    title: 'Loop Over Items Guide',
    overview: 'Chunks large lists into predictable batch sizes with batch metadata.',
    steps: [
      'Set Batch Size (e.g. 5 or 10 items per batch).',
      'Wire "batch" handle for per-batch steps and "done" handle for final summary steps.',
    ],
    expressions: ['{{ $json._batchIndex }}', '{{ $json._batchCount }}'],
  },
  parallel_fork: {
    title: 'Parallel Fork Guide',
    overview: 'Clones incoming items simultaneously to Branch A and Branch B.',
    steps: [
      'Connect Branch A and Branch B to independent notification or storage paths.',
      'Optionally tag items with their origin branch name.',
    ],
    expressions: ['{{ $json._branch }}'],
  },
  error_branch: {
    title: 'Try / Error Guard Guide',
    overview: 'Checks required fields on each item and cleanly separates valid records from invalid ones.',
    steps: [
      'List comma-separated required field keys (e.g. id, email, amount).',
      'Wire "valid" output to main processing and "error" output to logging or Slack alerts.',
    ],
    expressions: ['{{ $json._validationError }}'],
  },
  sub_workflow: {
    title: 'Execute Sub-Workflow Guide',
    overview: 'Invokes another saved workflow in your workspace and returns its final output items.',
    steps: [
      'Choose any target workflow from the Target Sub-Workflow dropdown.',
      'Pass items into this node; the sub-workflow processes them and hands back results.',
    ],
    constraints: ['Avoid circular loops where Workflow A invokes itself directly or indirectly.'],
    expressions: ['{{ $json }}'],
  },
  bluesky: {
    title: 'Bluesky (AT Protocol) Guide',
    overview: 'Publishes posts, fetches profiles, and reads author feeds directly via Bluesky AT Protocol HTTP endpoints (free, instant setup with App Password).',
    steps: [
      'Create a Bluesky credential (Basic Auth) using your Bluesky handle as Username and a Bluesky App Password as Secret Value, or supply a Bearer accessJwt.',
      'Choose an action: Create Post, Get Profile, or Get Author Feed.',
      'Compose post text with {{ $json.* }} expressions and optional link preview URL.',
    ],
    credentialsNote: 'Use Bluesky Basic Auth (handle + App Password) or a Bearer accessJwt.',
    expressions: ['{{ $json.text }}', '{{ $json.url }}'],
  },
  youtube: {
    title: 'YouTube Data API v3 Guide',
    overview: 'Queries channels, searches public videos, posts comments, or updates video metadata using official YouTube Data API v3 endpoints.',
    steps: [
      'Create a YouTube credential in Google Cloud with an OAuth 2.0 Bearer token (or API Key Header X-Goog-Api-Key for read-only search/channel actions).',
      'Select List Channel, Search Videos, Post Comment, or Update Video.',
      'Provide Channel ID, Video ID, or Search Query as needed.',
    ],
    credentialsNote: 'Requires a Google Cloud Project OAuth Bearer token for writes (comments/updates) or API key for public reads.',
    expressions: ['{{ $json.title }}', '{{ $json.videoId }}', '{{ $json.comment }}'],
  },
  instagram: {
    title: 'Instagram Graph API Guide',
    overview: 'Publishes images or Reels via Meta 2-step media container publishing, lists media posts, and reads Business/Creator account stats.',
    steps: [
      'Connect a Meta Graph API Bearer Token with instagram_basic and instagram_content_publish permissions.',
      'Enter your Instagram Graph User ID (IG Business/Creator ID).',
      'For Publish Media, supply a publicly reachable image or video URL plus caption.',
    ],
    credentialsNote: 'Requires a Meta App Review / Business or Creator Instagram Graph API token.',
    expressions: ['{{ $json.mediaUrl }}', '{{ $json.caption }}'],
  },
  facebook: {
    title: 'Facebook Pages API Guide',
    overview: 'Posts status updates, link shares, or photos to a Facebook Page and fetches recent Page posts via Graph API v21.0.',
    steps: [
      'Save a Facebook Page Access Token (Bearer) with pages_manage_posts and pages_read_engagement scopes.',
      'Enter the numeric Facebook Page ID.',
      'Choose Create Post, Post Photo by URL, or List Posts.',
    ],
    credentialsNote: 'Requires a Page Access Token from Meta Graph API.',
    expressions: ['{{ $json.message }}', '{{ $json.linkUrl }}'],
  },
  threads: {
    title: 'Threads API Guide',
    overview: 'Creates text or image posts using the official 2-step Threads publishing flow and retrieves recent profile threads.',
    steps: [
      'Save a Meta Threads OAuth 2.0 Bearer Token with threads_basic and threads_content_publish scopes.',
      'Use "me" or a specific numeric Threads User ID.',
      'Pick Create Post (Text or Image), List Posts, or Get Profile.',
    ],
    credentialsNote: 'Requires a public Threads profile and Meta Threads API access token.',
    expressions: ['{{ $json.text }}', '{{ $json.imageUrl }}'],
  },
  tiktok: {
    title: 'TikTok Content Posting API Guide',
    overview: 'Publishes videos from a verified public URL (PULL_FROM_URL), checks publish status, or reads creator info via TikTok Open API v2.',
    steps: [
      'Save a TikTok OAuth 2.0 Bearer Token with user.info.basic and video.publish scopes.',
      'For Publish Video by URL, enter a verified HTTPS video URL, title, and privacy level.',
      'Note: Unaudited developer apps can post with SELF_ONLY privacy until TikTok app review completes.',
    ],
    credentialsNote: 'Requires a TikTok Developer App OAuth 2.0 access token.',
    expressions: ['{{ $json.videoUrl }}', '{{ $json.title }}'],
  },
  linkedin: {
    title: 'LinkedIn REST API Guide',
    overview: 'Publishes posts to personal profiles or company pages and reads authenticated user profile info via LinkedIn REST API.',
    steps: [
      'Save a LinkedIn OAuth 2.0 Bearer Token with w_member_social (or w_organization_social) and openid/profile scopes.',
      'Specify Author URN (e.g. urn:li:person:12345 or urn:li:organization:67890).',
      'Compose post commentary and optional article URL.',
    ],
    credentialsNote: 'Requires a LinkedIn Developer App Bearer token with Share on LinkedIn product approval.',
    expressions: ['{{ $json.text }}', '{{ $json.url }}'],
  },
  x_twitter: {
    title: 'X (Twitter) API v2 Guide',
    overview: 'Publishes posts, runs recent search queries, and reads authenticated account details via X API v2.',
    steps: [
      'Save an X API v2 OAuth 2.0 User Access Token (tweet.read, tweet.write, users.read) as a Bearer credential.',
      'Choose Create Post, Search Recent Posts, or Get Authenticated User.',
      'Respect X API tier limits (pay-per-use / paid tiers apply).',
    ],
    credentialsNote: 'Requires an X Developer Account API v2 Bearer/OAuth 2.0 token.',
    expressions: ['{{ $json.text }}', '{{ $json.query }}'],
  },
};

export function getNodeDocumentation(type: NodeTypeId): NodeDocumentation {
  const custom = CUSTOM_DOCS[type];
  if (custom) return custom;

  const def = NODE_CATALOG_MAP[type];
  const paramKeys = def ? Object.keys(def.defaultParams).filter((k) => k !== 'credentialId') : [];
  const hasCred = Boolean(def && 'credentialId' in def.defaultParams);

  return {
    title: `${def?.name || type} Usage Guide`,
    overview: def?.description || 'Configure input parameters and test this step to inspect live JSON output.',
    steps: [
      hasCred
        ? `Select or create a ${def?.name || 'provider'} credential under Credentials & Platform Connections.`
        : 'Confirm required connection or webhook parameters above.',
      paramKeys.length > 0
        ? `Configure key fields (${paramKeys.slice(0, 4).join(', ')}), binding upstream values via {{ $json.* }} where needed.`
        : 'Review node configuration fields above.',
      'Click "Test step" to run upstream nodes and verify the Output JSON structure.',
    ],
    credentialsNote: hasCred
      ? `Requires a saved ${def?.name || 'platform'} API key or OAuth token in Credentials.`
      : undefined,
    expressions: ['{{ $json }}', '{{ $json.name }}', '{{ $json.email }}', '{{ $now }}'],
  };
}
