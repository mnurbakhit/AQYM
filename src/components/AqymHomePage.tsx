import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Bot,
  Code2,
  Cpu,
  CreditCard,
  GitBranch,
  Globe,
  Mail,
  MapPin,
  MessageCircle,
  MessageSquare,
  Moon,
  Phone,
  Server,
  ShoppingBag,
  Sparkles,
  Sun,
  Workflow as WorkflowIcon,
  Wrench,
} from 'lucide-react';
import { checkoutNodeGateway } from '../data/billing';
import { AI_MODEL_OPTIONS, NODE_CATALOG } from '../data/nodeCatalog';
import { WORKFLOW_TEMPLATES } from '../data/starterWorkflows';
import { useI18n } from '../i18n/I18nContext';
import { AuthUser, WebsitePlatformSettings } from '../types/workflow';
import { isSafeBrowserAssetUrl } from '../utils/siteBranding';
import { PlanCheckout } from './PlanCheckout';
import type { LocalPlanPreview } from '../data/billing';

interface AqymHomePageProps {
  currentUser: AuthUser | null;
  authToken: string | null;
  websiteSettings?: WebsitePlatformSettings;
  disabledConnectorTypes?: string[];
  onBillingAuth: (mode: 'login' | 'register') => void;
  onTestPlanChanged: (preview: LocalPlanPreview) => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onOpenAuth: (mode: 'login' | 'register') => void;
  onEnterWorkspace: () => void;
}

type IntegrationCategory = 'all' | 'ai' | 'messaging' | 'tools' | 'payments_flow';
type PublicPage = 'home' | 'about';

interface IntegrationGroup {
  id: string;
  name: string;
  category: Exclude<IntegrationCategory, 'all'>;
  categoryLabel: string;
  summary: string;
  icon: React.ReactNode;
}

const DEFAULT_HERO_IMAGE = '/src/assets/images/aqym_platform_hero_1796588414262.jpg';
const DEFAULT_PIPELINE_IMAGE = '/src/assets/images/aqym_cloud_pipeline_1796588415060.jpg';
const DEFAULT_MISSION_TEXT =
  'Our mission is to empower every team to automate complex APIs, AI models, and everyday business operations from one dependable canvas.';

const INTEGRATIONS: IntegrationGroup[] = [
  {
    id: 'frontier-ai',
    name: 'Gemini, OpenAI & Claude',
    category: 'ai',
    categoryLabel: 'AI Models',
    summary: 'Built-in Gemini reasoning paired with GPT-4.1, GPT-4o, and Claude Sonnet 4.',
    icon: <Sparkles className="w-4 h-4 text-[#EA4B2B]" />,
  },
  {
    id: 'open-models',
    name: 'DeepSeek, Grok, OpenRouter & Sonar',
    category: 'ai',
    categoryLabel: 'AI Models',
    summary: 'Route DeepSeek R1/V3, xAI Grok, Groq, Mistral, and Perplexity search models.',
    icon: <Bot className="w-4 h-4 text-indigo-500" />,
  },
  {
    id: 'direct-bots',
    name: 'Telegram Bot DM & WhatsApp Cloud',
    category: 'messaging',
    categoryLabel: 'Messaging',
    summary: 'Deliver direct subscriber alerts, template messages, and interactive bot updates.',
    icon: <MessageCircle className="w-4 h-4 text-emerald-500" />,
  },
  {
    id: 'team-comms',
    name: 'Microsoft Teams, Slack, Resend & Twilio',
    category: 'messaging',
    categoryLabel: 'Messaging',
    summary: 'Automate channel cards, Discord webhooks, transactional email, and SMS alerts.',
    icon: <MessageSquare className="w-4 h-4 text-sky-500" />,
  },
  {
    id: 'engineering-ops',
    name: 'GitHub, GitLab, Jira, Asana & Zendesk',
    category: 'tools',
    categoryLabel: 'Business Tools',
    summary: 'Sync pull requests, engineering issues, Kanban boards, and customer escalations.',
    icon: <Code2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />,
  },
  {
    id: 'commerce-data',
    name: 'Shopify, HubSpot, Notion & Sheets',
    category: 'tools',
    categoryLabel: 'Business Tools',
    summary: 'Keep storefront orders, CRM leads, Airtable bases, and spreadsheets aligned.',
    icon: <ShoppingBag className="w-4 h-4 text-amber-500" />,
  },
  {
    id: 'merchant-billing',
    name: 'QPay, Stripe, PayPal & HiPay',
    category: 'payments_flow',
    categoryLabel: 'Payments',
    summary: 'Generate QR invoices or payment links and trigger flows on verified settlement.',
    icon: <CreditCard className="w-4 h-4 text-[#EA4B2B]" />,
  },
  {
    id: 'flow-engine',
    name: 'Webhooks, Parallel Fork & Sub-Flows',
    category: 'payments_flow',
    categoryLabel: 'Flow Logic',
    summary: 'Ingest HTTP events, branch batches, isolate errors, and reuse modular graphs.',
    icon: <GitBranch className="w-4 h-4 text-emerald-500" />,
  },
];

const INTEGRATION_TABS: { id: IntegrationCategory; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'ai', label: 'AI Models' },
  { id: 'messaging', label: 'Messaging' },
  { id: 'tools', label: 'Business Tools' },
  { id: 'payments_flow', label: 'Payments & Flow' },
];

export const AqymHomePage: React.FC<AqymHomePageProps> = ({
  currentUser,
  authToken,
  websiteSettings,
  disabledConnectorTypes = [],
  onBillingAuth,
  onTestPlanChanged,
  darkMode,
  onToggleDarkMode,
  onOpenAuth,
  onEnterWorkspace,
}) => {
  const { languages, locale, setLocale, t } = useI18n();
  const [heroImgError, setHeroImgError] = useState(false);
  const [pipelineImgError, setPipelineImgError] = useState(false);
  const [aboutImgError, setAboutImgError] = useState(false);
  const [activeCategory, setActiveCategory] = useState<IntegrationCategory>('all');
  const [publicPage, setPublicPage] = useState<PublicPage>(() =>
    window.location.hash === '#/about' || window.location.pathname === '/about' ? 'about' : 'home'
  );

  const brandName = websiteSettings?.platformName?.trim() || 'A2U';
  const showLogo = websiteSettings?.showLogo !== false;
  const safeLogoUrl = showLogo ? isSafeBrowserAssetUrl(websiteSettings?.logoUrl) : '';
  const showHeroImage = websiteSettings?.showHeroImage !== false;
  const heroSrc = isSafeBrowserAssetUrl(websiteSettings?.heroImageUrl) || DEFAULT_HERO_IMAGE;
  const showPipelineImage = websiteSettings?.showPipelineImage !== false;
  const pipelineSrc = isSafeBrowserAssetUrl(websiteSettings?.pipelineImageUrl) || DEFAULT_PIPELINE_IMAGE;
  const showMetrics = websiteSettings?.showMetrics !== false;
  const showCapabilities = websiteSettings?.showCapabilities !== false;
  const showIntegrations = websiteSettings?.showIntegrations !== false;
  const showPlans = websiteSettings?.showPlans !== false;
  const showLanguageSwitcher = websiteSettings?.showLanguageSwitcher !== false;
  const showContactInfo = websiteSettings?.showContactInfo !== false;
  const showCompanyMission = websiteSettings?.showCompanyMission !== false;
  const companyMission = websiteSettings?.companyMission?.trim() || DEFAULT_MISSION_TEXT;
  const showAboutPage = websiteSettings?.showAboutPage !== false;
  const showAboutImage = websiteSettings?.showAboutImage !== false;
  const aboutImageSrc = isSafeBrowserAssetUrl(websiteSettings?.aboutImageUrl) || pipelineSrc;
  const aboutHeadline =
    websiteSettings?.aboutHeadline?.trim() ||
    'Built to make resilient cloud automation effortless for growing teams.';
  const aboutSubtitle =
    websiteSettings?.aboutSubtitle?.trim() ||
    `${brandName} brings visual node orchestration, frontier AI providers, local payment rails, and continuous background execution into one cohesive platform.`;
  const aboutStoryParagraphs = (
    websiteSettings?.aboutStory?.trim() ||
    `Teams shouldn't have to stitch together brittle scripts, scattered cron jobs, and disconnected API glue just to run reliable daily operations.\n\nWe created ${brandName} so engineers, operators, and product builders can inspect every JSON step visually, connect global LLMs and regional merchant gateways, and run workflows continuously on the server.`
  )
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const aboutHighlights =
    Array.isArray(websiteSettings?.aboutHighlights) && websiteSettings.aboutHighlights.length > 0
      ? websiteSettings.aboutHighlights
      : [
          {
            title: '01. Transparent Execution',
            description: 'Inspect live inputs, outputs, timings, and errors for every workflow node without guesswork.',
          },
          {
            title: '02. Multi-Provider AI Choice',
            description: 'Pair built-in Gemini workflows with OpenAI, Anthropic Claude, DeepSeek, Grok, and saved credentials.',
          },
          {
            title: '03. Local & Global Integrations',
            description: 'Bridge messaging bots, CRMs, developer tools, and regional payment hooks inside one graph.',
          },
        ];
  const footerRights = websiteSettings?.footerText?.trim() || t('home.footer.rights');

  const resolvedPage: PublicPage = publicPage === 'about' && showAboutPage ? 'about' : 'home';

  useEffect(() => {
    const syncFromHash = () => {
      if (window.location.hash === '#/about' || window.location.pathname === '/about') {
        setPublicPage('about');
      } else if (!window.location.hash || window.location.hash === '#top') {
        setPublicPage('home');
      }
    };
    window.addEventListener('hashchange', syncFromHash);
    return () => window.removeEventListener('hashchange', syncFromHash);
  }, []);

  const navigateHomeSection = (anchorId?: string) => {
    setPublicPage('home');
    if (window.location.hash === '#/about') {
      window.history.replaceState(null, '', anchorId ? `#${anchorId}` : '#top');
    }
    window.requestAnimationFrame(() => {
      if (!anchorId || anchorId === 'top') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        document.getElementById(anchorId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  };

  const navigateAboutPage = () => {
    if (!showAboutPage) return;
    setPublicPage('about');
    window.history.replaceState(null, '', '#/about');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const connectorCount = useMemo(() => {
    const disabledSet = new Set(disabledConnectorTypes);
    const activeCatalogNodes = NODE_CATALOG.filter(
      (n) => n.type !== 'payment_checkout' && !checkoutNodeGateway(n.type) && !disabledSet.has(n.type)
    ).length;
    return activeCatalogNodes + Math.max(0, AI_MODEL_OPTIONS.length - 1);
  }, [disabledConnectorTypes]);

  const visibleIntegrations = useMemo(() => {
    if (activeCategory === 'all') return INTEGRATIONS;
    return INTEGRATIONS.filter((item) => item.category === activeCategory);
  }, [activeCategory]);

  return (
    <div className="min-h-screen w-full overflow-y-auto bg-slate-50 dark:bg-[#0B0E14] text-slate-900 dark:text-slate-100">
      {/* Top Bar Contract: Exactly 3 zones separated by gap-8 */}
      <header className="fixed top-0 inset-x-0 z-40 border-b border-slate-200 dark:border-[#1E2433] bg-white/95 dark:bg-[#0D1017]/95 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => navigateHomeSection('top')}
            aria-label={brandName}
            className="inline-flex items-center gap-2.5 text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            {safeLogoUrl ? (
              <img
                src={safeLogoUrl}
                alt={brandName}
                referrerPolicy="no-referrer"
                className="h-8 w-auto max-w-[160px] object-contain"
              />
            ) : (
              <span>{brandName}</span>
            )}
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
            {showCapabilities && (
              <button
                type="button"
                onClick={() => navigateHomeSection('capabilities')}
                className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {t('home.nav.platform')}
              </button>
            )}
            {showIntegrations && (
              <button
                type="button"
                onClick={() => navigateHomeSection('integrations')}
                className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {t('home.nav.integrations')}
              </button>
            )}
            {showAboutPage && (
              <button
                type="button"
                onClick={navigateAboutPage}
                className={`hover:text-slate-900 dark:hover:text-white underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  resolvedPage === 'about'
                    ? 'text-[#EA4B2B] underline font-semibold'
                    : 'hover:underline'
                }`}
              >
                {t('home.nav.about')}
              </button>
            )}
            {showPlans && (
              <button
                type="button"
                onClick={() => navigateHomeSection('plans')}
                className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {t('home.nav.plans')}
              </button>
            )}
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

      {resolvedPage === 'about' ? (
        <main className="max-w-7xl mx-auto px-6 pt-24 pb-16 md:pt-28 space-y-12">
          {/* Top navigation breadcrumb + editorial intro */}
          <div className="space-y-6">
            <button
              type="button"
              onClick={() => navigateHomeSection('top')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-[#EA4B2B] transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to {brandName} Home</span>
            </button>

            <div className={`grid grid-cols-1 ${showAboutImage ? 'lg:grid-cols-12' : ''} gap-10 items-center`}>
              <div className={`${showAboutImage ? 'lg:col-span-7' : 'max-w-3xl'} space-y-4`}>
                <p className="text-xs font-semibold text-[#EA4B2B] tracking-tight">
                  {t('home.nav.about')} · {brandName}
                </p>

                <h1
                  className="font-bold tracking-tight text-slate-900 dark:text-white text-balance leading-[1.1]"
                  style={{ fontSize: 'clamp(2rem, 3.6vw, 3.15rem)' }}
                >
                  {aboutHeadline}
                </h1>

                <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-2xl">
                  {aboutSubtitle}
                </p>

                {(websiteSettings?.aboutFoundedYear || websiteSettings?.aboutHeadquarters) && (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 pt-1">
                    {websiteSettings?.aboutFoundedYear && (
                      <span className="tabular-nums">Founded {websiteSettings.aboutFoundedYear}</span>
                    )}
                    {websiteSettings?.aboutFoundedYear && websiteSettings?.aboutHeadquarters && (
                      <span aria-hidden="true">·</span>
                    )}
                    {websiteSettings?.aboutHeadquarters && (
                      <span>{websiteSettings.aboutHeadquarters}</span>
                    )}
                  </div>
                )}
              </div>

              {showAboutImage && (
                <div className="lg:col-span-5">
                  <div className="rounded-2xl border border-slate-200 dark:border-[#242B3A] bg-[#0D1017] overflow-hidden">
                    {!aboutImgError ? (
                      <img
                        src={aboutImageSrc}
                        alt={`About ${brandName}`}
                        referrerPolicy="no-referrer"
                        onError={() => setAboutImgError(true)}
                        className="w-full h-64 lg:h-72 object-cover"
                      />
                    ) : (
                      <div className="w-full h-64 flex flex-col items-center justify-center p-8 text-slate-300">
                        <WorkflowIcon className="w-10 h-10 text-[#EA4B2B] mb-3" />
                        <span className="text-sm font-semibold">{brandName}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Single-sentence Mission Strip */}
          {showCompanyMission && companyMission && (
            <section className="border-t border-b border-slate-200 dark:border-[#1E2433] py-8">
              <div className="max-w-4xl space-y-2">
                <div className="text-xs font-semibold text-[#EA4B2B]">
                  {t('home.mission.label')}
                </div>
                <p className="text-lg md:text-xl font-medium text-slate-900 dark:text-white leading-relaxed text-balance">
                  {companyMission}
                </p>
              </div>
            </section>
          )}

          {/* Story + Team Note */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-10">
            <div className="lg:col-span-7 space-y-4">
              <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                Our Story
              </h2>
              <div className="space-y-4 text-sm md:text-[15px] text-slate-600 dark:text-slate-300 leading-relaxed max-w-2xl">
                {aboutStoryParagraphs.map((paragraph, index) => (
                  <p key={index}>{paragraph}</p>
                ))}
              </div>
            </div>

            <div className="lg:col-span-5 space-y-5">
              <div className="p-6 rounded-xl border border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#12161F] space-y-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Built by Automation Practitioners
                </h3>
                <p className="text-xs md:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  {websiteSettings?.aboutTeamNote?.trim() ||
                    'Engineered by builders focused on clean developer ergonomics, transparent execution logs, and regional payment readiness.'}
                </p>
                <div className="pt-2 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => (currentUser ? onEnterWorkspace() : onOpenAuth('register'))}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#EA4B2B] hover:bg-[#D43F21] transition-colors cursor-pointer"
                  >
                    <span>{currentUser ? t('home.cta.open_app') : t('home.cta.get_started')}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  {showPlans && (
                    <button
                      type="button"
                      onClick={() => navigateHomeSection('plans')}
                      className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[#EA4B2B] hover:underline cursor-pointer"
                    >
                      {t('home.nav.plans')}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* Editorial Pillars Grid */}
          {aboutHighlights.length > 0 && (
            <section className="border-t border-slate-200 dark:border-[#1E2433] pt-10 space-y-6">
              <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                How We Build
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {aboutHighlights.map((item, idx) => (
                  <div
                    key={idx}
                    className="p-6 rounded-xl border border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#12161F] space-y-2"
                  >
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      {item.title}
                    </h3>
                    <p className="text-xs md:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                      {item.description}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}
        </main>
      ) : (
        <>
          {/* Hero Split */}
          <section id="top" className="max-w-7xl mx-auto px-6 pt-24 pb-10 md:pt-28 md:pb-14 scroll-mt-20">
            <div className={`grid grid-cols-1 ${showHeroImage ? 'lg:grid-cols-12' : ''} gap-10 items-stretch`}>
              <div className={`${showHeroImage ? 'lg:col-span-6' : 'max-w-3xl'} flex flex-col justify-between space-y-6`}>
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

                {showLanguageSwitcher && (
                  <div className="pt-4 border-t border-slate-200 dark:border-[#1E2433] flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 mr-2">
                      <Globe className="w-3.5 h-3.5 text-[#EA4B2B]" />
                      <span>{t('lang.title')}</span>
                    </span>
                    {languages.map((lang) => (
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
                )}
              </div>

              {showHeroImage && (
                <div className="lg:col-span-6">
                  <div className="h-full min-h-[280px] rounded-2xl border border-slate-200 dark:border-[#242B3A] bg-[#0D1017] overflow-hidden relative">
                    {!heroImgError ? (
                      <img
                        src={heroSrc}
                        alt={`${brandName} modular automation canvas`}
                        referrerPolicy="no-referrer"
                        onError={() => setHeroImgError(true)}
                        className="w-full h-full object-cover aspect-video lg:aspect-auto"
                      />
                    ) : (
                      <div className="w-full h-full min-h-[300px] flex flex-col items-center justify-center p-8 bg-gradient-to-br from-[#141821] to-[#0B0E14] text-slate-300">
                        <WorkflowIcon className="w-10 h-10 text-[#EA4B2B] mb-3" />
                        <span className="text-sm font-semibold">{brandName} Automation Canvas</span>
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
              )}
            </div>

            {/* One-Sentence Company Mission Band */}
            {showCompanyMission && companyMission && (
              <div className="mt-10 pt-6 border-t border-slate-200 dark:border-[#1E2433] flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1 max-w-4xl">
                  <div className="text-xs font-semibold text-[#EA4B2B]">
                    {t('home.mission.label')}
                  </div>
                  <p className="text-base md:text-lg font-medium text-slate-900 dark:text-slate-100 leading-relaxed">
                    {companyMission}
                  </p>
                </div>
                {showAboutPage && (
                  <button
                    type="button"
                    onClick={navigateAboutPage}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#EA4B2B] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span>{t('home.nav.about')} {brandName}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {/* Platform metrics */}
            {showMetrics && (
              <div className="mt-8 grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="p-5 rounded-xl border border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#12161F]">
                  <div className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
                    {connectorCount}+
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {t('home.metrics.connectors')}
                  </div>
                </div>
                <div className="p-5 rounded-xl border border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#12161F]">
                  <div className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
                    {WORKFLOW_TEMPLATES.length}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {t('home.metrics.templates')}
                  </div>
                </div>
                <div className="p-5 rounded-xl border border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#12161F]">
                  <div className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
                    {languages.length}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {t('home.metrics.languages')}
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Capabilities Asymmetric Grid */}
          {showCapabilities && (
            <section
              id="capabilities"
              className="max-w-7xl mx-auto px-6 py-12 border-t border-slate-200 dark:border-[#1E2433] scroll-mt-20"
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
          )}

          {/* Integrations & Pipeline Engine Split */}
          {showIntegrations && (
            <section
              id="integrations"
              className="max-w-7xl mx-auto px-6 py-12 border-t border-slate-200 dark:border-[#1E2433] scroll-mt-20"
            >
              <div className={`grid grid-cols-1 ${showPipelineImage ? 'lg:grid-cols-12' : ''} gap-8 items-stretch`}>
                {showPipelineImage && (
                  <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-[#242B3A] bg-[#0D1017] overflow-hidden relative">
                    {!pipelineImgError ? (
                      <img
                        src={pipelineSrc}
                        alt={`${brandName} distributed pipeline modules`}
                        referrerPolicy="no-referrer"
                        onError={() => setPipelineImgError(true)}
                        className="w-full h-full object-cover aspect-video lg:aspect-auto"
                      />
                    ) : (
                      <div className="w-full h-full min-h-[280px] flex flex-col items-center justify-center p-8 text-slate-300">
                        <Cpu className="w-10 h-10 text-[#EA4B2B] mb-3" />
                        <span className="text-sm font-semibold">{brandName} Pipeline Engine</span>
                      </div>
                    )}
                  </div>
                )}

                <div className={`${showPipelineImage ? 'lg:col-span-7' : ''} flex flex-col justify-between space-y-6`}>
                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                        {t('home.sections.integrations_title')}
                      </h2>
                      <p className="text-sm text-slate-600 dark:text-slate-400 max-w-2xl leading-relaxed">
                        {t('home.sections.integrations_sub')}
                      </p>
                    </div>

                    {/* Interactive Category Filter Bar */}
                    <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-[#141821] w-fit max-w-full overflow-x-auto">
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

                    {/* Curated Connector Showcase */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
                      {visibleIntegrations.map((item) => (
                        <div
                          key={item.id}
                          className="p-4 rounded-xl border border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#12161F] space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white min-w-0">
                              <span className="shrink-0">{item.icon}</span>
                              <span className="truncate">{item.name}</span>
                            </div>
                            <span className="text-[11px] text-slate-400 dark:text-slate-500 whitespace-nowrap shrink-0">
                              {item.categoryLabel}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                            {item.summary}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="pt-2 flex items-center justify-between gap-4 border-t border-slate-200 dark:border-[#1E2433]">
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      Browse and configure all {connectorCount}+ nodes inside the workflow editor.
                    </span>
                    <button
                      type="button"
                      onClick={() => (currentUser ? onEnterWorkspace() : onOpenAuth('register'))}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#EA4B2B] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>{currentUser ? t('home.cta.open_app') : t('home.cta.get_started')}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </section>
          )}

          {showPlans && (
            <PlanCheckout
              authToken={authToken}
              user={currentUser}
              onSignInForBilling={() => onBillingAuth('login')}
              onRegister={() => onBillingAuth('register')}
              onTestPlanChanged={onTestPlanChanged}
            />
          )}
        </>
      )}

      <footer className="border-t border-slate-200 dark:border-[#1E2433] bg-white dark:bg-[#0D1017]">
        <div className="max-w-7xl mx-auto px-6 py-8 space-y-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
            <div className="flex items-center gap-3">
              <span className="font-bold text-slate-900 dark:text-white">{brandName}</span>
              <span aria-hidden="true">·</span>
              <span>{footerRights}</span>
            </div>

            <div className="flex items-center gap-5">
              {showCapabilities && (
                <button
                  type="button"
                  onClick={() => navigateHomeSection('capabilities')}
                  className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap cursor-pointer"
                >
                  {t('home.nav.platform')}
                </button>
              )}
              {showIntegrations && (
                <button
                  type="button"
                  onClick={() => navigateHomeSection('integrations')}
                  className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap cursor-pointer"
                >
                  {t('home.nav.integrations')}
                </button>
              )}
              {showAboutPage && (
                <button
                  type="button"
                  onClick={navigateAboutPage}
                  className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap cursor-pointer"
                >
                  {t('home.nav.about')}
                </button>
              )}
              {showPlans && (
                <button
                  type="button"
                  onClick={() => navigateHomeSection('plans')}
                  className="hover:underline underline-offset-4 whitespace-nowrap cursor-pointer"
                >
                  {t('home.nav.plans')}
                </button>
              )}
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

          {showContactInfo &&
            (websiteSettings?.contactEmail || websiteSettings?.contactPhone || websiteSettings?.contactAddress) && (
              <div className="pt-3 border-t border-slate-100 dark:border-[#1B2231] flex flex-wrap items-center gap-5 text-xs text-slate-500 dark:text-slate-400">
                {websiteSettings?.contactEmail && (
                  <a
                    href={`mailto:${websiteSettings.contactEmail}`}
                    className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white"
                  >
                    <Mail className="w-3.5 h-3.5 text-[#EA4B2B]" />
                    <span>{websiteSettings.contactEmail}</span>
                  </a>
                )}
                {websiteSettings?.contactPhone && (
                  <span className="inline-flex items-center gap-1.5 font-mono">
                    <Phone className="w-3.5 h-3.5 text-[#EA4B2B]" />
                    <span>{websiteSettings.contactPhone}</span>
                  </span>
                )}
                {websiteSettings?.contactAddress && (
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-[#EA4B2B]" />
                    <span>{websiteSettings.contactAddress}</span>
                  </span>
                )}
              </div>
            )}
        </div>
      </footer>
    </div>
  );
};
