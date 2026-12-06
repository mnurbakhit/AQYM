import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BarChart3,
  Bot,
  Cpu,
  Database,
  GitBranch,
  Globe,
  Loader2,
  MessageSquare,
  Moon,
  Send,
  Server,
  ShoppingBag,
  Sparkles,
  Sun,
  Webhook,
  Wrench,
  Workflow as WorkflowIcon,
} from 'lucide-react';
import { USAGE_PLAN_CATALOG } from '../data/usagePlans';
import { useI18n } from '../i18n/I18nContext';
import { LANGUAGE_OPTIONS } from '../i18n/translations';
import { AppLocale, AuthUser } from '../types/workflow';

interface AqymHomePageProps {
  currentUser: AuthUser | null;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onOpenAuth: (mode: 'login' | 'register') => void;
  onEnterWorkspace: () => void;
}

type IntegrationCategory = 'all' | 'ai' | 'messaging' | 'data' | 'logic';

interface IntegrationItem {
  id: string;
  name: string;
  category: Exclude<IntegrationCategory, 'all'>;
  summary: string;
  icon: React.ReactNode;
}

const HERO_IMAGE_PATH = '/src/assets/images/aqym_platform_hero_1796588414262.jpg';
const PIPELINE_IMAGE_PATH = '/src/assets/images/aqym_cloud_pipeline_1796588415060.jpg';

const INTEGRATIONS: IntegrationItem[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    category: 'ai',
    summary: 'Reasoning, structured extraction, and step repair.',
    icon: <Sparkles className="w-4 h-4 text-[#EA4B2B]" />,
  },
  {
    id: 'multi-llm',
    name: 'OpenAI, Claude & Groq',
    category: 'ai',
    summary: 'Bring your API credentials for GPT-4o, Sonnet, and Llama.',
    icon: <Bot className="w-4 h-4 text-slate-600 dark:text-slate-300" />,
  },
  {
    id: 'telegram',
    name: 'Telegram Bot DM',
    category: 'messaging',
    summary: 'Broadcast alerts or send direct user messages via bot.',
    icon: <Send className="w-4 h-4 text-sky-500" />,
  },
  {
    id: 'slack-discord',
    name: 'Slack, Discord & SendGrid',
    category: 'messaging',
    summary: 'Route team notifications and transactional emails.',
    icon: <MessageSquare className="w-4 h-4 text-emerald-500" />,
  },
  {
    id: 'commerce-crm',
    name: 'Shopify, Stripe & HubSpot',
    category: 'data',
    summary: 'Sync orders, payment events, and CRM lead scoring.',
    icon: <ShoppingBag className="w-4 h-4 text-amber-500" />,
  },
  {
    id: 'sheets-notion',
    name: 'Sheets, Notion & Airtable',
    category: 'data',
    summary: 'Append structured records and keep tables synchronized.',
    icon: <Database className="w-4 h-4 text-indigo-500" />,
  },
  {
    id: 'webhook-http',
    name: 'Webhooks & HTTP Client',
    category: 'logic',
    summary: 'Receive external requests and call any REST endpoint.',
    icon: <Webhook className="w-4 h-4 text-[#EA4B2B]" />,
  },
  {
    id: 'flow-branching',
    name: 'Parallel Fork, Loop & Sub-Flows',
    category: 'logic',
    summary: 'Split batches, catch failures, and reuse modular graphs.',
    icon: <GitBranch className="w-4 h-4 text-emerald-500" />,
  },
];

const INTEGRATION_TABS: { id: IntegrationCategory; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'ai', label: 'AI Models' },
  { id: 'messaging', label: 'Messaging' },
  { id: 'data', label: 'Commerce & Data' },
  { id: 'logic', label: 'Flow Logic' },
];

export const AqymHomePage: React.FC<AqymHomePageProps> = ({
  currentUser,
  darkMode,
  onToggleDarkMode,
  onOpenAuth,
  onEnterWorkspace,
}) => {
  const { locale, setLocale, autoTranslate, setAutoTranslate, t, translateTexts, isTranslating } =
    useI18n();
  const [heroImgError, setHeroImgError] = useState(false);
  const [pipelineImgError, setPipelineImgError] = useState(false);
  const [activeCategory, setActiveCategory] = useState<IntegrationCategory>('all');

  const [sampleText, setSampleText] = useState(
    'Order #4821 confirmed: send Telegram alert, summarize intent, and append row to Sheets.'
  );
  const [translatedOutput, setTranslatedOutput] = useState<string>('');
  const [translateError, setTranslateError] = useState<string | null>(null);

  const visibleIntegrations = useMemo(() => {
    if (activeCategory === 'all') return INTEGRATIONS;
    return INTEGRATIONS.filter((item) => item.category === activeCategory);
  }, [activeCategory]);

  const handleRunLiveTranslate = async (target: AppLocale = locale) => {
    setTranslateError(null);
    if (!sampleText.trim()) return;
    if (target === 'en') {
      setTranslatedOutput(sampleText);
      return;
    }
    try {
      const res = await translateTexts({ preview: sampleText }, target);
      setTranslatedOutput(res.preview || sampleText);
    } catch (err) {
      setTranslateError(
        err instanceof Error ? err.message : 'Translation requires a Gemini API key on server.'
      );
    }
  };

  const formatCompactTokens = (tokens: number) => {
    if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(tokens % 1_000_000 === 0 ? 0 : 1)}M`;
    if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`;
    return String(tokens);
  };

  return (
    <div className="min-h-screen w-full overflow-y-auto bg-slate-50 dark:bg-[#0B0E14] text-slate-900 dark:text-slate-100">
      {/* Top Bar Contract: Exactly 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-[#1E2433] bg-white/90 dark:bg-[#0D1017]/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            AQYM
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
            <a
              href="#capabilities"
              className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              {t('home.nav.platform')}
            </a>
            <a
              href="#integrations"
              className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              {t('home.nav.integrations')}
            </a>
            <a
              href="#localization"
              className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              {t('home.nav.languages')}
            </a>
            <a
              href="#plans"
              className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              {t('home.nav.plans')}
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => (currentUser ? onEnterWorkspace() : onOpenAuth('login'))}
              className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#EA4B2B] hover:bg-[#D43F21] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {currentUser ? t('home.cta.open_app') : t('home.cta.signin')}
            </button>
          </div>
        </div>
      </header>

      {/* Hero Split */}
      <section id="top" className="max-w-7xl mx-auto px-6 pt-12 pb-10 md:pt-16 md:pb-14">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-between space-y-6">
            <div className="space-y-5">
              <p className="text-xs font-semibold text-[#EA4B2B] tracking-tight">
                {t('home.hero.kicker')}
              </p>

              <h1
                className="font-bold tracking-tight text-slate-900 dark:text-white text-balance leading-[1.08]"
                style={{ fontSize: 'clamp(2.25rem, 3.8vw, 3.5rem)' }}
              >
                {t('home.hero.title')}
              </h1>

              <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
                {t('home.hero.subtitle')}
              </p>

              <div className="flex flex-wrap items-center gap-4 pt-1">
                {currentUser ? (
                  <button
                    type="button"
                    onClick={onEnterWorkspace}
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-lg text-sm font-semibold text-white bg-[#EA4B2B] hover:bg-[#D43F21] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span>{t('home.cta.open_app')}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => onOpenAuth('register')}
                      className="inline-flex items-center gap-2 px-5 py-3 rounded-lg text-sm font-semibold text-white bg-[#EA4B2B] hover:bg-[#D43F21] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>{t('home.cta.get_started')}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenAuth('login')}
                      className="text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-[#EA4B2B] dark:hover:text-[#EA4B2B] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer px-2 py-2"
                    >
                      {t('home.cta.signin')}
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Compact locale quick switcher (short codes only so names are not repeated) */}
            <div className="pt-4 border-t border-slate-200 dark:border-[#1E2433] flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 mr-2">
                <Globe className="w-3.5 h-3.5 text-[#EA4B2B]" />
                <span>{t('lang.title')}</span>
              </span>
              {LANGUAGE_OPTIONS.map((lang) => (
                <button
                  key={lang.code}
                  type="button"
                  onClick={() => setLocale(lang.code)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    locale === lang.code
                      ? 'bg-[#EA4B2B] text-white'
                      : 'bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D] text-slate-700 dark:text-slate-300 hover:border-[#EA4B2B]'
                  }`}
                >
                  {lang.short}
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="h-full min-h-[280px] rounded-2xl border border-slate-200 dark:border-[#242B3A] bg-[#0D1017] overflow-hidden relative">
              {!heroImgError ? (
                <img
                  src={HERO_IMAGE_PATH}
                  alt="AQYM architectural modular automation mesh"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroImgError(true)}
                  className="w-full h-full object-cover aspect-video lg:aspect-auto"
                />
              ) : (
                <div className="w-full h-full min-h-[300px] flex flex-col items-center justify-center p-8 bg-gradient-to-br from-[#141821] to-[#0B0E14] text-slate-300">
                  <WorkflowIcon className="w-10 h-10 text-[#EA4B2B] mb-3" />
                  <span className="text-sm font-semibold">AQYM Automation Canvas</span>
                </div>
              )}
              <div className="absolute inset-x-0 bottom-0 p-5 bg-gradient-to-t from-black/85 via-black/40 to-transparent">
                <div className="flex items-center justify-between text-xs text-slate-200">
                  <span>Visual Flow Canvas</span>
                  <span>Webhook · Schedule · AI</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Full-Width 4-Column KPI Strip (unique numbers and labels) */}
        <div className="mt-10 grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-5 rounded-xl border border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#12161F]">
            <div className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums">18+</div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {t('home.metrics.connectors')}
            </div>
          </div>
          <div className="p-5 rounded-xl border border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#12161F]">
            <div className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums">14</div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {t('home.metrics.templates')}
            </div>
          </div>
          <div className="p-5 rounded-xl border border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#12161F]">
            <div className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums">24/7</div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {t('home.metrics.runtime')}
            </div>
          </div>
          <div className="p-5 rounded-xl border border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#12161F]">
            <div className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums">5</div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {t('home.metrics.languages')}
            </div>
          </div>
        </div>
      </section>

      {/* Capabilities Asymmetric Grid */}
      <section
        id="capabilities"
        className="max-w-7xl mx-auto px-6 py-12 border-t border-slate-200 dark:border-[#1E2433]"
      >
        <div className="max-w-2xl mb-8 space-y-1.5">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {t('home.sections.capabilities_title')}
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {t('home.sections.capabilities_sub')}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
          <div className="md:col-span-7 p-6 rounded-xl border border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#12161F] space-y-2.5">
            <WorkflowIcon className="w-5 h-5 text-[#EA4B2B]" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              {t('home.sections.cap_01_title')}
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {t('home.sections.cap_01_desc')}
            </p>
          </div>

          <div className="md:col-span-5 p-6 rounded-xl border border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#12161F] space-y-2.5">
            <Server className="w-5 h-5 text-emerald-500" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              {t('home.sections.cap_02_title')}
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {t('home.sections.cap_02_desc')}
            </p>
          </div>

          <div className="md:col-span-5 p-6 rounded-xl border border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#12161F] space-y-2.5">
            <Wrench className="w-5 h-5 text-[#EA4B2B]" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              {t('home.sections.cap_03_title')}
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {t('home.sections.cap_03_desc')}
            </p>
          </div>

          <div className="md:col-span-7 p-6 rounded-xl border border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#12161F] space-y-2.5">
            <BarChart3 className="w-5 h-5 text-sky-500" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              {t('home.sections.cap_04_title')}
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {t('home.sections.cap_04_desc')}
            </p>
          </div>
        </div>
      </section>

      {/* Integrations & Pipeline Engine Split */}
      <section
        id="integrations"
        className="max-w-7xl mx-auto px-6 py-12 border-t border-slate-200 dark:border-[#1E2433]"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-[#242B3A] bg-[#0D1017] overflow-hidden relative">
            {!pipelineImgError ? (
              <img
                src={PIPELINE_IMAGE_PATH}
                alt="AQYM distributed pipeline modules"
                referrerPolicy="no-referrer"
                onError={() => setPipelineImgError(true)}
                className="w-full h-full object-cover aspect-video lg:aspect-auto"
              />
            ) : (
              <div className="w-full h-full min-h-[280px] flex flex-col items-center justify-center p-8 text-slate-300">
                <Cpu className="w-10 h-10 text-[#EA4B2B] mb-3" />
                <span className="text-sm font-semibold">AQYM Pipeline Engine</span>
              </div>
            )}
          </div>

          <div className="lg:col-span-7 flex flex-col justify-between space-y-6">
            <div className="space-y-4">
              <div className="space-y-1.5">
                <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                  {t('home.sections.integrations_title')}
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  {t('home.sections.integrations_sub')}
                </p>
              </div>

              {/* Interactive Category Filter Bar */}
              <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-[#141821] w-fit">
                {INTEGRATION_TABS.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveCategory(tab.id)}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      activeCategory === tab.id
                        ? 'bg-white dark:bg-[#1E2433] text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Filtered Connector Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
                {visibleIntegrations.map((item) => (
                  <div
                    key={item.id}
                    className="p-4 rounded-xl border border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#12161F] space-y-1.5"
                  >
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                      {item.icon}
                      <span>{item.name}</span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      {item.summary}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Native Multilingual Workspace & Live Translation Sandbox */}
      <section
        id="localization"
        className="max-w-7xl mx-auto px-6 py-12 border-t border-slate-200 dark:border-[#1E2433]"
      >
        <div className="p-6 md:p-8 rounded-2xl border border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#12161F] grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-5 space-y-4">
            <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              {t('home.sections.lang_title')}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {t('home.sections.lang_desc')}
            </p>
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={autoTranslate}
                onChange={(e) => setAutoTranslate(e.target.checked)}
                className="accent-[#EA4B2B] cursor-pointer"
              />
              <span>{t('lang.auto_translate')}</span>
            </label>
          </div>

          <div className="lg:col-span-7 space-y-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {LANGUAGE_OPTIONS.map((opt) => (
                <button
                  key={opt.code}
                  type="button"
                  onClick={() => {
                    setLocale(opt.code);
                    handleRunLiveTranslate(opt.code);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    locale === opt.code
                      ? 'bg-[#EA4B2B] text-white'
                      : 'bg-slate-100 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] text-slate-700 dark:text-slate-300 hover:border-[#EA4B2B]'
                  }`}
                >
                  {opt.nativeName}
                </button>
              ))}
            </div>

            <textarea
              rows={2}
              value={sampleText}
              onChange={(e) => setSampleText(e.target.value)}
              className="w-full p-3 text-xs rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#EA4B2B]"
            />

            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                disabled={isTranslating}
                onClick={() => handleRunLiveTranslate(locale)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#EA4B2B] hover:bg-[#D43F21] disabled:opacity-55 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isTranslating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Activity className="w-3.5 h-3.5" />
                )}
                <span>
                  Translate ({LANGUAGE_OPTIONS.find((l) => l.code === locale)?.nativeName || 'Target'})
                </span>
              </button>
              {translateError && (
                <span className="text-xs text-red-500">{translateError}</span>
              )}
            </div>

            {translatedOutput && (
              <div className="p-3.5 rounded-lg border border-emerald-500/30 bg-emerald-500/8 text-xs text-slate-800 dark:text-slate-100 leading-relaxed">
                {translatedOutput}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Transparent Usage Plans */}
      <section
        id="plans"
        className="max-w-7xl mx-auto px-6 py-12 border-t border-slate-200 dark:border-[#1E2433]"
      >
        <div className="max-w-2xl mb-8 space-y-1.5">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {t('home.sections.plans_title')}
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {t('home.sections.plans_sub')}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {USAGE_PLAN_CATALOG.map((plan) => (
            <div
              key={plan.id}
              className={`p-5 rounded-xl border bg-white dark:bg-[#12161F] flex flex-col justify-between space-y-5 ${
                plan.id === 'pro'
                  ? 'border-[#EA4B2B]/60'
                  : 'border-slate-200 dark:border-[#242B3A]'
              }`}
            >
              <div className="space-y-4">
                <div className="space-y-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      {plan.name}
                    </h3>
                    <span className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                      ${plan.monthlyPriceUsd}
                      <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                        /mo
                      </span>
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{plan.audience}</p>
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {plan.description}
                </p>

                <dl className="pt-3 border-t border-slate-200 dark:border-[#1E2433] space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400">Workflows</dt>
                    <dd className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {plan.limits.maxWorkflows}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400">Active Schedules</dt>
                    <dd className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {plan.limits.maxPublishedWorkflows}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400">Daily Runs</dt>
                    <dd className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {plan.limits.dailyExecutionsLimit.toLocaleString()}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400">Monthly AI Tokens</dt>
                    <dd className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {formatCompactTokens(plan.limits.monthlyAiTokensLimit)}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400">Min Poll Interval</dt>
                    <dd className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {plan.limits.minScheduleIntervalSeconds}s
                    </dd>
                  </div>
                </dl>
              </div>

              <button
                type="button"
                onClick={() => (currentUser ? onEnterWorkspace() : onOpenAuth('register'))}
                className={`w-full py-2 px-4 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  plan.id === 'pro'
                    ? 'bg-[#EA4B2B] hover:bg-[#D43F21] text-white'
                    : 'border border-slate-300 dark:border-[#2A3245] text-slate-800 dark:text-slate-100 hover:border-[#EA4B2B]'
                }`}
              >
                {currentUser ? t('home.cta.open_app') : `Start ${plan.name}`}
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 dark:border-[#1E2433] bg-white dark:bg-[#0D1017]">
        <div className="max-w-7xl mx-auto px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-3">
            <span className="font-bold text-slate-900 dark:text-white">AQYM</span>
            <span aria-hidden="true">·</span>
            <span>{t('home.footer.rights')}</span>
          </div>

          <div className="flex items-center gap-5">
            <a href="#capabilities" className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap">
              {t('home.nav.platform')}
            </a>
            <a href="#integrations" className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap">
              {t('home.nav.integrations')}
            </a>
            <a href="#plans" className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap">
              {t('home.nav.plans')}
            </a>
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white cursor-pointer whitespace-nowrap"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span>{darkMode ? 'Light' : 'Dark'}</span>
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
