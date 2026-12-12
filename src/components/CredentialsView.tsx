import React, { useState } from 'react';
import { KeyRound, Pencil, Plus, Trash2 } from 'lucide-react';
import { Credential } from '../types/workflow';
import type { WorkspaceGateway } from '../data/billing';
import { WorkspacePaymentConnections } from './WorkspacePaymentConnections';
import { PersonalAiConnection } from './PersonalAiConnection';

interface CredentialsViewProps {
  credentials: Credential[];
  authToken: string | null;
  canManagePayments: boolean;
  selectedPaymentGateway?: WorkspaceGateway;
  onBackToPaymentNode?: () => void;
  onSaveCredential: (cred: Credential) => void;
  onDeleteCredential: (id: string) => void;
}

interface ProviderPreset {
  id: string;
  label: string;
  defaultName: string;
  type: Credential['type'];
  headerName?: string;
  hint: string;
}

const SOCIAL_SETUP: Record<string, { url: string; requirement: string }> = {
  bluesky: { url: 'https://bsky.app/settings/app-passwords', requirement: 'Create an app password; do not use your account password.' },
  telegram: { url: 'https://t.me/BotFather', requirement: 'Create a bot and obtain its token.' },
  youtube: { url: 'https://console.cloud.google.com/', requirement: 'Enable YouTube Data API and obtain OAuth user consent for writes.' },
  instagram: { url: 'https://developers.facebook.com/', requirement: 'Configure a professional account and approved publishing permissions.' },
  facebook: { url: 'https://developers.facebook.com/', requirement: 'Obtain a Page access token with publishing permissions.' },
  threads: { url: 'https://developers.facebook.com/', requirement: 'Configure Threads OAuth and publishing permissions.' },
  tiktok: { url: 'https://developers.tiktok.com/', requirement: 'Configure Content Posting API and required approval.' },
  linkedin: { url: 'https://www.linkedin.com/developers/', requirement: 'Enable the relevant product and member or organization permissions.' },
  x_twitter: { url: 'https://developer.x.com/', requirement: 'Obtain user-context authorization for publishing and check API access.' },
};

const PROVIDER_PRESETS: ProviderPreset[] = [
  { id: 'gemini', label: 'Google Gemini', defaultName: 'Google Gemini API Key', type: 'api_key_header', headerName: 'x-goog-api-key', hint: 'Paste your own Google AI Studio Gemini API key.' },
  { id: 'openai', label: 'OpenAI', defaultName: 'OpenAI API Key', type: 'bearer_token', hint: 'Paste your OpenAI sk-... secret key.' },
  { id: 'anthropic', label: 'Anthropic', defaultName: 'Anthropic Claude Key', type: 'api_key_header', headerName: 'x-api-key', hint: 'Paste your Anthropic sk-ant-... API key.' },
  { id: 'deepseek', label: 'DeepSeek', defaultName: 'DeepSeek API Key', type: 'bearer_token', hint: 'Paste your DeepSeek sk-... key for DeepSeek-V3 & R1.' },
  { id: 'xai', label: 'xAI Grok', defaultName: 'xAI Grok API Key', type: 'bearer_token', hint: 'Paste your xAI API key for Grok 3 models.' },
  { id: 'openrouter', label: 'OpenRouter', defaultName: 'OpenRouter API Key', type: 'bearer_token', hint: 'Paste your OpenRouter sk-or-... key to access multiple LLMs.' },
  { id: 'perplexity', label: 'Perplexity', defaultName: 'Perplexity Sonar Key', type: 'bearer_token', hint: 'Paste your Perplexity pplx-... key for Sonar web-grounded models.' },
  { id: 'groq', label: 'Groq', defaultName: 'Groq API Key', type: 'bearer_token', hint: 'Paste your Groq gsk_... API key.' },
  { id: 'mistral', label: 'Mistral', defaultName: 'Mistral API Key', type: 'bearer_token', hint: 'Paste your Mistral API key.' },
  { id: 'cerebras', label: 'Cerebras', defaultName: 'Cerebras API Key', type: 'bearer_token', hint: 'Paste your Cerebras Inference API key.' },
  { id: 'cohere', label: 'Cohere', defaultName: 'Cohere API Key', type: 'bearer_token', hint: 'Paste your Cohere API key.' },
  { id: 'github', label: 'GitHub', defaultName: 'GitHub Personal Token', type: 'bearer_token', hint: 'Fine-grained or classic PAT with repo/issues scope.' },
  { id: 'gitlab', label: 'GitLab', defaultName: 'GitLab Access Token', type: 'api_key_header', headerName: 'PRIVATE-TOKEN', hint: 'Use a GitLab personal, project or group access token.' },
  { id: 'jira', label: 'Jira Cloud', defaultName: 'Jira Cloud Basic Auth', type: 'basic_auth', hint: 'Enter your Atlassian email as Username and Jira API Token as Secret Value.' },
  { id: 'asana', label: 'Asana', defaultName: 'Asana PAT', type: 'bearer_token', hint: 'Asana Personal Access Token from Developer Console.' },
  { id: 'trello', label: 'Trello', defaultName: 'Trello Key & Token', type: 'basic_auth', hint: 'Enter your Trello API Key as Username and API Token as Secret Value.' },
  { id: 'zendesk', label: 'Zendesk', defaultName: 'Zendesk API Token', type: 'basic_auth', hint: 'Enter "you@company.com/token" as Username and Zendesk API Token as Secret Value.' },
  { id: 'slack', label: 'Slack', defaultName: 'Slack Bot Token', type: 'bearer_token', hint: 'Bot User OAuth Token (xoxb-...) with chat:write.' },
  { id: 'telegram', label: 'Telegram', defaultName: 'Telegram Bot Token', type: 'bearer_token', hint: 'BotFather token (e.g. 123456:ABC-DEF...).' },
  { id: 'whatsapp', label: 'WhatsApp Cloud', defaultName: 'WhatsApp Cloud Token', type: 'bearer_token', hint: 'Meta WhatsApp Business Cloud API permanent or system-user access token.' },
  { id: 'twilio', label: 'Twilio', defaultName: 'Twilio SMS Auth', type: 'basic_auth', hint: 'Enter Twilio Account SID (AC...) as Username and Auth Token as Secret Value.' },
  { id: 'resend', label: 'Resend', defaultName: 'Resend API Key', type: 'bearer_token', hint: 'Paste your Resend re_... API key for the Resend Email node.' },
  { id: 'sendgrid', label: 'SendGrid', defaultName: 'SendGrid API Key', type: 'bearer_token', hint: 'SendGrid Mail Send API key (SG...).' },
  { id: 'notion', label: 'Notion', defaultName: 'Notion Integration', type: 'bearer_token', hint: 'Internal Integration Secret (secret_... / ntn_...).' },
  { id: 'airtable', label: 'Airtable', defaultName: 'Airtable PAT', type: 'bearer_token', hint: 'Personal Access Token with data.records:read/write.' },
  { id: 'stripe', label: 'Stripe', defaultName: 'Stripe Secret Key', type: 'bearer_token', hint: 'Restricted or secret key (sk_test_... / rk_...).' },
  { id: 'hubspot', label: 'HubSpot', defaultName: 'HubSpot Private App', type: 'bearer_token', hint: 'Private App Access Token with CRM scopes.' },
  { id: 'linear', label: 'Linear', defaultName: 'Linear API Key', type: 'api_key_header', headerName: 'Authorization', hint: 'Personal API key from Linear Settings > API.' },
  { id: 'google', label: 'Google OAuth', defaultName: 'Google OAuth Bearer', type: 'bearer_token', hint: 'OAuth 2.0 Access Token with Sheets/Drive scopes.' },
  { id: 'shopify', label: 'Shopify', defaultName: 'Shopify Admin Token', type: 'api_key_header', headerName: 'X-Shopify-Access-Token', hint: 'Admin API access token (shpat_...).' },
  { id: 'bluesky', label: 'Bluesky (AT Protocol)', defaultName: 'Bluesky App Password', type: 'basic_auth', hint: 'Enter your Bluesky handle (e.g. name.bsky.social) as Username and a Bluesky App Password as Secret Value. Or use Bearer Token for an accessJwt.' },
  { id: 'youtube', label: 'YouTube Data API v3', defaultName: 'YouTube OAuth Token', type: 'bearer_token', hint: 'OAuth 2.0 Bearer access token from your Google Cloud Project (or API Key header X-Goog-Api-Key for public reads).' },
  { id: 'instagram', label: 'Instagram Graph API', defaultName: 'Instagram Graph Token', type: 'bearer_token', hint: 'Meta Graph API access token for a Business or Creator account with instagram_basic & instagram_content_publish.' },
  { id: 'facebook', label: 'Facebook Pages API', defaultName: 'Facebook Page Token', type: 'bearer_token', hint: 'Facebook Page Access Token with pages_manage_posts and pages_read_engagement scopes.' },
  { id: 'threads', label: 'Threads API', defaultName: 'Threads Access Token', type: 'bearer_token', hint: 'Meta Threads OAuth 2.0 Bearer token with threads_basic and threads_content_publish scopes.' },
  { id: 'tiktok', label: 'TikTok Content API', defaultName: 'TikTok OAuth Token', type: 'bearer_token', hint: 'TikTok Open API v2 OAuth 2.0 Bearer token with user.info.basic and video.publish scopes.' },
  { id: 'linkedin', label: 'LinkedIn REST API', defaultName: 'LinkedIn OAuth Token', type: 'bearer_token', hint: 'LinkedIn OAuth 2.0 Bearer token with openid, profile, and w_member_social / w_organization_social scopes.' },
  { id: 'x_twitter', label: 'X (Twitter) API v2', defaultName: 'X API v2 Token', type: 'bearer_token', hint: 'X API v2 OAuth 2.0 User Access Token (tweet.read, tweet.write, users.read) or App Bearer token.' },
  { id: 'cloudflare', label: 'Cloudflare', defaultName: 'Cloudflare API Token', type: 'bearer_token', hint: 'Use a scoped API token for the relevant account or zone.' },
  { id: 'digitalocean', label: 'DigitalOcean', defaultName: 'DigitalOcean API Token', type: 'bearer_token', hint: 'Use a personal access token with the permissions your workflow needs.' },
  { id: 'vercel', label: 'Vercel', defaultName: 'Vercel Access Token', type: 'bearer_token', hint: 'Use an access token scoped to your team.' },
  { id: 'sentry', label: 'Sentry', defaultName: 'Sentry Auth Token', type: 'bearer_token', hint: 'Use a Sentry authentication token with scoped permissions.' },
  { id: 'custom', label: 'Custom API', defaultName: 'Custom Credential', type: 'bearer_token', hint: 'Any Bearer, Custom Header, or Basic Auth credential.' },
];

export const CredentialsView: React.FC<CredentialsViewProps> = ({
  credentials,
  authToken,
  canManagePayments,
  selectedPaymentGateway,
  onBackToPaymentNode,
  onSaveCredential,
  onDeleteCredential,
}) => {
  const [selectedPreset, setSelectedPreset] = useState<string>('openai');
  const [name, setName] = useState('OpenAI API Key');
  const [type, setType] = useState<Credential['type']>('bearer_token');
  const [headerName, setHeaderName] = useState('X-API-Key');
  const [username, setUsername] = useState('');
  const [value, setValue] = useState('');
  const [editing, setEditing] = useState<Credential>();
  const [search, setSearch] = useState('');
  const [providerSearch, setProviderSearch] = useState('');
  const [socialOnly, setSocialOnly] = useState(false);
  const visibleProviders = PROVIDER_PRESETS.filter(p => (!socialOnly || Object.prototype.hasOwnProperty.call(SOCIAL_SETUP, p.id)) && `${p.label} ${p.id}`.toLowerCase().includes(providerSearch.trim().toLowerCase()));
  const visible = credentials.filter((credential) => `${credential.name} ${credential.provider ?? ''} ${credential.type}`.toLowerCase().includes(search.trim().toLowerCase()));

  const activePreset = PROVIDER_PRESETS.find((p) => p.id === selectedPreset) || PROVIDER_PRESETS[0];

  const handleSelectPreset = (preset: ProviderPreset) => {
    setSelectedPreset(preset.id);
    setName(preset.defaultName);
    setType(preset.type);
    setHeaderName(preset.headerName ?? 'X-API-Key');
    setEditing(undefined);
    setValue('');
    setUsername('');
  };

  const editCredential = (credential: Credential) => {
    setEditing(credential);
    setSelectedPreset(PROVIDER_PRESETS.find((preset) => preset.label === credential.provider)?.id ?? 'custom');
    setName(credential.name);
    setType(credential.type);
    setHeaderName(credential.headerName ?? 'X-API-Key');
    setUsername(credential.username ?? '');
    setValue('');
    document.getElementById('connection-form')?.scrollIntoView({ block: 'nearest' });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const enteredSecret = value.trim();
    const hasExistingSecret = Boolean(editing?.hasValue || editing?.value);
    if (!name.trim() || (!enteredSecret && !hasExistingSecret)) return;
    if (type === 'basic_auth' && !username.trim()) return;
    onSaveCredential({
      id: editing?.id ?? `cred_${crypto.randomUUID()}`,
      name: name.trim(),
      provider: editing?.provider ?? activePreset.label,
      type,
      headerName: type === 'api_key_header' ? headerName.trim() || 'X-API-Key' : undefined,
      username: type === 'basic_auth' ? username.trim() : undefined,
      value: enteredSecret || editing?.value || '',
      hasValue: Boolean(enteredSecret || hasExistingSecret),
      maskedValue: enteredSecret
        ? `••••••••${enteredSecret.length > 4 ? enteredSecret.slice(-4) : ''}`
        : editing?.maskedValue,
      version: editing?.version,
      createdAt: editing?.createdAt ?? new Date().toISOString(),
    });
    handleSelectPreset(activePreset);
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 md:p-8">
      <div className="max-w-6xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Credentials & Platform Connections
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Save provider credentials for connector and HTTP Request nodes. The added platform presets supply authentication headers for HTTP requests.
          </p>
        </div>

        {authToken && <WorkspacePaymentConnections token={authToken}
          initialGateway={selectedPaymentGateway} onBack={onBackToPaymentNode} />}

        {authToken && <PersonalAiConnection key={authToken} token={authToken}/>}
        {/* Provider Quick-Select Presets */}
        <div className="space-y-2.5">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Select Platform or AI Provider
          </span>
          <input type="search" aria-label="Search integration providers" placeholder="Find an integration…" value={providerSearch} onChange={e => setProviderSearch(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm" />
          <button type="button" aria-pressed={socialOnly} onClick={() => setSocialOnly(v => !v)} className="rounded-lg border px-3 py-2 text-xs font-semibold">{socialOnly ? "Show all providers" : "Social & Publishing"}</button>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
            {visibleProviders.map((preset) => (
              <button
                key={preset.id}
                type="button"
                aria-pressed={selectedPreset === preset.id}
                onClick={() => handleSelectPreset(preset)}
                className={`px-3 py-3 rounded-lg text-xs text-left font-medium transition-colors cursor-pointer ${
                  selectedPreset === preset.id
                    ? 'bg-[#2563EB] text-white'
                    : 'bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D] text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        {visibleProviders.length === 0 && <p role="status" className="text-sm text-slate-500">No matching integrations. Try another search.</p>}
        {/* Add Credential Form */}
        <form
          id="connection-form"
          onSubmit={handleSubmit}
          className="p-5 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] space-y-4"
        >
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {editing ? `Edit ${editing.name}` : `Connect ${activePreset.label}`}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {activePreset.hint}
            </p>
          </div>

          {Object.prototype.hasOwnProperty.call(SOCIAL_SETUP, selectedPreset) && selectedPreset !== 'telegram' && <section className="rounded-xl border border-blue-200 dark:border-blue-900 p-4 space-y-2 text-sm">
            <h3 className="font-semibold">Account setup</h3>
            <p>{SOCIAL_SETUP[selectedPreset].requirement}</p>
            <a href={SOCIAL_SETUP[selectedPreset].url} target="_blank" rel="noopener noreferrer" className="underline">Open provider setup</a>
            <p className="text-xs text-slate-500">Saving a token does not verify access or publishing approval.</p>
          </section>}
          {selectedPreset === 'telegram' && <section aria-label="Telegram setup" className="rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/30 p-4 space-y-2 text-sm">
            <h3 className="font-semibold">Connect a Telegram bot</h3>
            <p>1. Open BotFather and create a bot using /newbot.</p>
            <p>2. Paste the bot token into Secret Value and save the credential.</p>
            <p>3. Select this credential in a Telegram node and choose Verify bot connection.</p>
            <a href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer" className="inline-block font-semibold text-blue-700 dark:text-blue-300 underline">Open BotFather</a>
          </section>}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Credential Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Auth Type
              </label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as Credential['type'])}
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-900 dark:text-slate-100"
              >
                <option value="bearer_token">Bearer Token</option>
                <option value="api_key_header">Custom Header API Key</option>
                <option value="basic_auth">Basic Auth</option>
              </select>
            </div>

            {type === 'api_key_header' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Header Name
                </label>
                <input
                  type="text"
                  value={headerName}
                  onChange={(e) => setHeaderName(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            {type === 'basic_auth' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Username
                </label>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            <div className={type === 'bearer_token' ? 'md:col-span-2' : ''}>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Token / Secret Value
              </label>
              <input
                type="password"
                required={!editing}
                autoComplete="new-password"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={editing ? 'Leave empty to keep current secret' : 'Paste token or API key'}
                className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="flex justify-end gap-3">
            {editing && <button type="button" className="text-xs text-slate-500" onClick={() => handleSelectPreset(activePreset)}>Cancel</button>}
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {editing ? 'Save changes' : 'Save connection'}
            </button>
          </div>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Saved connections ({credentials.length})</h2>
          <input type="search" aria-label="Search saved connections" placeholder="Search saved connections" value={search} onChange={(event) => setSearch(event.target.value)} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-[#262D3D] dark:bg-[#141821]" />
        </div>
        {/* Stored Credentials List */}
        <div className="border border-slate-200 dark:border-[#262D3D] rounded-xl bg-white dark:bg-[#141821] divide-y divide-slate-200 dark:divide-[#262D3D]">
          {credentials.length === 0 ? (
            <div className="p-8 text-center">
              <KeyRound className="w-7 h-7 text-slate-400 mx-auto mb-2" />
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No external platform credentials saved yet. Choose any provider above to add one.
              </p>
            </div>
          ) : (
            visible.length === 0 ? <p className="p-6 text-xs text-slate-500">No connections match your search.</p> : visible.map((cred) => (
              <div
                key={cred.id}
                className="px-5 py-3.5 flex items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {cred.name}
                  </p>
                  <p
                    data-no-translate
                    className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono"
                  >
                    {cred.provider ? `${cred.provider} · ` : ''}
                    {cred.type} · {cred.maskedValue || `••••••••${cred.value.length > 4 ? cred.value.slice(-4) : ''}`}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                <button type="button" onClick={() => editCredential(cred)} className="rounded-lg p-1.5 text-slate-400 hover:text-[#2563EB] dark:hover:text-[#60A5FA]" aria-label={`Edit ${cred.name}`}>
                  <Pencil className="w-4 h-4" />
                </button>
                <button
                  onClick={() => { if (editing?.id === cred.id) handleSelectPreset(activePreset); onDeleteCredential(cred.id); }}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  title="Delete credential"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
