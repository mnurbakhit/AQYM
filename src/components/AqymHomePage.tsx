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
import { isSafeBrowserAssetUrl, resolveThemeLogoUrl } from '../utils/siteBranding';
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

const DEFAULT_HERO_IMAGE = '/src/assets/images/a2u_studio_hero_1797096549426.jpg';
const DEFAULT_PIPELINE_IMAGE = '/src/assets/images/a2u_blueprint_pipeline_1797096550967.jpg';
const DEFAULT_ABOUT_IMAGE = '/src/assets/images/a2u_craft_about_1797096550719.jpg';
const DEFAULT_MISSION_TEXT =
  'Our mission is to empower every team to automate complex APIs, AI models, and everyday business operations from one dependable canvas.';

const INTEGRATIONS: IntegrationGroup[] = [
  {
    id: 'frontier-ai',
    name: 'Gemini, OpenAI & Claude',
    category: 'ai',
    categoryLabel: 'AI Models',
    summary: 'Built-in Gemini reasoning paired with GPT-4.1, GPT-4o, and Claude Sonnet 4.',
    icon: <Sparkles className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA]" />,
  },
  {
    id: 'open-models',
    name: 'DeepSeek, Grok, OpenRouter & Sonar',
    category: 'ai',
    categoryLabel: 'AI Models',
    summary: 'Route DeepSeek R1/V3, xAI Grok, Groq, Mistral, and Perplexity search models.',
    icon: <Bot className="w-4 h-4 text-sky-600 dark:text-sky-400" />,
  },
  {
    id: 'direct-bots',
    name: 'Bluesky, YouTube, Instagram, Facebook, Threads, TikTok, LinkedIn & X',
    category: 'messaging',
    categoryLabel: 'Social APIs',
    summary: 'Publish posts, videos, reels, and fetch feeds via official REST & Graph social APIs.',
    icon: <Globe className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA]" />,
  },
  {
    id: 'team-comms',
    name: 'Telegram, WhatsApp, Teams, Slack, Resend & Twilio',
    category: 'messaging',
    categoryLabel: 'Messaging',
    summary: 'Deliver Bot DMs, channel cards, Discord webhooks, transactional email, and SMS alerts.',
    icon: <MessageCircle className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />,
  },
  {
    id: 'engineering-ops',
    name: 'GitHub, GitLab, Jira, Asana & Zendesk',
    category: 'tools',
    categoryLabel: 'Business Tools',
    summary: 'Sync pull requests, engineering issues, Kanban boards, and customer escalations.',
    icon: <Code2 className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA]" />,
  },
  {
    id: 'commerce-data',
    name: 'Shopify, HubSpot, Notion & Sheets',
    category: 'tools',
    categoryLabel: 'Business Tools',
    summary: 'Keep storefront orders, CRM leads, Airtable bases, and spreadsheets aligned.',
    icon: <ShoppingBag className="w-4 h-4 text-amber-600 dark:text-amber-400" />,
  },
  {
    id: 'merchant-billing',
    name: 'QPay, Stripe, PayPal & HiPay',
    category: 'payments_flow',
    categoryLabel: 'Payments',
    summary: 'Generate QR invoices or payment links and trigger flows on verified settlement.',
    icon: <CreditCard className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA]" />,
  },
  {
    id: 'flow-engine',
    name: 'Webhooks, Parallel Fork & Sub-Flows',
    category: 'payments_flow',
    categoryLabel: 'Flow Logic',
    summary: 'Ingest HTTP events, branch batches, isolate errors, and reuse modular graphs.',
    icon: <GitBranch className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />,
  },
];

const INTEGRATION_TABS: { id: IntegrationCategory; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'ai', label: 'AI Models' },
  { id: 'messaging', label: 'Social & Messaging' },
  { id: 'tools', label: 'Business Tools' },
  { id: 'payments_flow', label: 'Payments & Flow' },
];

const BLUEPRINT_STAGES = [
  {
    index: '01',
    label: 'Event & Schedule',
    detail: 'Inbound webhooks, cron timers, or merchant settlement hooks.',
  },
  {
    index: '02',
    label: 'Typed Transform',
    detail: 'Deterministic JavaScript, AI model routing, and branching logic.',
  },
  {
    index: '03',
    label: 'Transactional Commit',
    detail: 'Persistent execution logs, checkpoint state, and verified delivery.',
  },
];

const BlueprintMark: React.FC = () => (
  <svg
    viewBox="0 0 28 28"
    fill="none"
    aria-hidden="true"
    className="w-7 h-7 shrink-0"
  >
    <rect
      x="1.5"
      y="1.5"
      width="25"
      height="25"
      rx="5"
      className="fill-[#2563EB] dark:fill-[#2563EB]"
    />
    <rect x="6" y="7" width="6" height="6" rx="1.2" className="fill-white" />
    <rect x="16" y="15" width="6" height="6" rx="1.2" className="fill-white/90" />
    <path
      d="M12 10H18.5C18.7761 10 19 10.2239 19 10.5V15"
      stroke="white"
      strokeWidth="2"
      strokeLinecap="square"
    />
    <path
      d="M9 13V17.5C9 17.7761 9.22386 18 9.5 18H16"
      stroke="white"
      strokeOpacity="0.65"
      strokeWidth="1.75"
      strokeLinecap="square"
    />
  </svg>
);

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
  const safeLogoUrl = resolveThemeLogoUrl(websiteSettings, darkMode);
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
  const aboutImageSrc = isSafeBrowserAssetUrl(websiteSettings?.aboutImageUrl) || DEFAULT_ABOUT_IMAGE;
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
    <div data-testid="signature-public" className="a2u-signature-public min-h-screen w-full overflow-y-auto bg-[#F7F8FA] dark:bg-[#090B0E] text-slate-900 dark:text-slate-100">
      {/* Architectural Top Bar: Clean 3-Zone Contract */}
      <header className="a2u-signature-header fixed top-0 inset-x-0 z-40 border-b border-slate-200/90 dark:border-[#1B202C] bg-[#F7F8FA]/92 dark:bg-[#090B0E]/92 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => navigateHomeSection('top')}
            aria-label={brandName}
            className="inline-flex items-center gap-2.5 text-lg font-bold tracking-tight font-display text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            {safeLogoUrl ? (
              <img
                src={safeLogoUrl}
                alt={brandName}
                referrerPolicy="no-referrer"
                className="h-8 w-auto max-w-[160px] object-contain"
              />
            ) : (
              <>
                <BlueprintMark />
                <span>{brandName}</span>
              </>
            )}
          </button>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-300">
            {showCapabilities && (
              <button
                type="button"
                onClick={() => navigateHomeSection('capabilities')}
                className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {t('home.nav.platform')}
              </button>
            )}
            {showIntegrations && (
              <button
                type="button"
                onClick={() => navigateHomeSection('integrations')}
                className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {t('home.nav.integrations')}
              </button>
            )}
            {showAboutPage && (
              <button
                type="button"
                onClick={navigateAboutPage}
                className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  resolvedPage === 'about'
                    ? 'text-[#2563EB] dark:text-[#60A5FA] font-semibold'
                    : 'hover:text-slate-950 dark:hover:text-white'
                }`}
              >
                {t('home.nav.about')}
              </button>
            )}
            {showPlans && (
              <button
                type="button"
                onClick={() => navigateHomeSection('plans')}
                className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {t('home.nav.plans')}
              </button>
            )}
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              data-testid="home-signin"
              onClick={() => (currentUser ? onEnterWorkspace() : onOpenAuth('login'))}
              className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {currentUser ? t('home.cta.open_app') : t('home.cta.signin')}
            </button>
          </div>
        </div>
      </header>

      {resolvedPage === 'about' ? (
        <main className="max-w-7xl mx-auto px-6 pt-24 pb-16 md:pt-28 space-y-12">
          <div className="space-y-6">
            <button
              type="button"
              onClick={() => navigateHomeSection('top')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-[#2563EB] dark:hover:text-[#60A5FA] transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to {brandName} Home</span>
            </button>

            <div className={`grid grid-cols-1 ${showAboutImage ? 'lg:grid-cols-12' : ''} gap-10 items-stretch`}>
              <div className={`${showAboutImage ? 'lg:col-span-7' : 'max-w-3xl'} flex flex-col justify-center space-y-4`}>
                <p className="font-mono text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] tracking-wide uppercase">
                  {t('home.nav.about')} · {brandName}
                </p>

                <h1
                  className="font-bold font-display tracking-tight text-slate-950 dark:text-white text-balance leading-[1.08]"
                  style={{ fontSize: 'clamp(2rem, 3.6vw, 3.2rem)' }}
                >
                  {aboutHeadline}
                </h1>

                <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-2xl">
                  {aboutSubtitle}
                </p>

                {(websiteSettings?.aboutFoundedYear || websiteSettings?.aboutHeadquarters) && (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-200 dark:border-[#1B202C]">
                    {websiteSettings?.aboutFoundedYear && (
                      <span className="font-mono tabular-nums">Founded {websiteSettings.aboutFoundedYear}</span>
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
                  <div className="h-full min-h-[260px] rounded-xl border border-slate-200 dark:border-[#222836] bg-[#101318] overflow-hidden relative">
                    {!aboutImgError ? (
                      <img
                        src={aboutImageSrc}
                        alt={`About ${brandName}`}
                        referrerPolicy="no-referrer"
                        onError={() => setAboutImgError(true)}
                        className="w-full h-full object-cover aspect-4/3"
                      />
                    ) : (
                      <div className="w-full h-64 flex flex-col items-center justify-center p-8 text-slate-300">
                        <WorkflowIcon className="w-10 h-10 text-[#2563EB] mb-3" />
                        <span className="text-sm font-semibold">{brandName}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {showCompanyMission && companyMission && (
            <section className="border-y border-slate-200 dark:border-[#1B202C] py-8">
              <div className="max-w-4xl space-y-2">
                <div className="font-mono text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] uppercase tracking-wide">
                  {t('home.mission.label')}
                </div>
                <p className="text-lg md:text-xl font-display font-medium text-slate-900 dark:text-white leading-relaxed text-balance">
                  {companyMission}
                </p>
              </div>
            </section>
          )}

          <section className="grid grid-cols-1 lg:grid-cols-12 gap-10">
            <div className="lg:col-span-7 space-y-4">
              <h2 className="text-xl font-bold font-display tracking-tight text-slate-950 dark:text-white">
                Our Story
              </h2>
              <div className="space-y-4 text-sm md:text-[15px] text-slate-600 dark:text-slate-300 leading-relaxed max-w-2xl">
                {aboutStoryParagraphs.map((paragraph, index) => (
                  <p key={index}>{paragraph}</p>
                ))}
              </div>
            </div>

            <div className="lg:col-span-5">
              <div className="p-6 rounded-xl border border-slate-200 dark:border-[#222836] border-t-2 border-t-[#2563EB] bg-white dark:bg-[#101318] space-y-3">
                <h3 className="text-sm font-semibold font-display text-slate-950 dark:text-white">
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
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] transition-colors cursor-pointer"
                  >
                    <span>{currentUser ? t('home.cta.open_app') : t('home.cta.get_started')}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  {showPlans && (
                    <button
                      type="button"
                      onClick={() => navigateHomeSection('plans')}
                      className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[#2563EB] dark:hover:text-[#60A5FA] hover:underline cursor-pointer"
                    >
                      {t('home.nav.plans')}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </section>

          {aboutHighlights.length > 0 && (
            <section className="border-t border-slate-200 dark:border-[#1B202C] pt-10 space-y-6">
              <h2 className="text-xl font-bold font-display tracking-tight text-slate-950 dark:text-white">
                How We Build
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-px bg-slate-200 dark:bg-[#1B202C] border border-slate-200 dark:border-[#1B202C] rounded-xl overflow-hidden">
                {aboutHighlights.map((item, idx) => (
                  <div
                    key={idx}
                    className="p-6 bg-white dark:bg-[#101318] space-y-2"
                  >
                    <h3 className="text-sm font-semibold font-display text-slate-950 dark:text-white">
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
          {/* Hero Split: Asymmetric Swiss Architectural Composition */}
          <section id="top" className="max-w-7xl mx-auto px-6 pt-24 pb-10 md:pt-28 md:pb-14 scroll-mt-20">
            <div className={`grid grid-cols-1 ${showHeroImage ? 'lg:grid-cols-12' : ''} gap-10 items-stretch`}>
              <div className={`${showHeroImage ? 'lg:col-span-6' : 'max-w-3xl'} flex flex-col justify-between space-y-6`}>
                <div className="space-y-5">
                  <p className="font-mono text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] tracking-wide uppercase">
                    {t('home.hero.kicker')}
                  </p>

                  <h1
                    className="font-bold font-display tracking-tight text-slate-950 dark:text-white text-balance leading-[1.06]"
                    style={{ fontSize: 'clamp(2.35rem, 4vw, 3.6rem)' }}
                  >
                    {t('home.hero.title')}
                  </h1>

                  <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
                    {t('home.hero.subtitle')}
                  </p>

                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    {currentUser ? (
                      <button
                        type="button"
                        onClick={onEnterWorkspace}
                        className="inline-flex items-center gap-2 px-5 py-3 rounded-lg text-sm font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <span>{t('home.cta.open_app')}</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => onOpenAuth('register')}
                          className="inline-flex items-center gap-2 px-5 py-3 rounded-lg text-sm font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <span>{t('home.cta.get_started')}</span>
                          <ArrowRight className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenAuth('login')}
                          className="px-4 py-3 rounded-lg text-sm font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-[#242B3A] bg-white/70 dark:bg-[#101318] hover:border-[#2563EB] dark:hover:border-[#3B82F6] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {t('home.cta.signin')}
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {showLanguageSwitcher && (
                  <div className="pt-4 border-t border-slate-200 dark:border-[#1B202C] flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 mr-2">
                      <Globe className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                      <span>{t('lang.title')}</span>
                    </span>
                    {languages.map((lang) => (
                      <button
                        key={lang.code}
                        type="button"
                        onClick={() => setLocale(lang.code)}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium font-mono transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          locale === lang.code
                            ? 'bg-[#2563EB] text-white'
                            : 'bg-white dark:bg-[#101318] border border-slate-200 dark:border-[#222836] text-slate-700 dark:text-slate-300 hover:border-[#2563EB]'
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
                  <div className="h-full min-h-[290px] rounded-xl border border-slate-200 dark:border-[#222836] bg-[#090B0E] overflow-hidden relative">
                    {!heroImgError ? (
                      <img
                        src={heroSrc}
                        alt={`${brandName} modular automation studio`}
                        referrerPolicy="no-referrer"
                        onError={() => setHeroImgError(true)}
                        className="w-full h-full object-cover aspect-video lg:aspect-auto"
                      />
                    ) : (
                      <div className="w-full h-full min-h-[300px] flex flex-col items-center justify-center p-8 bg-gradient-to-br from-[#101318] to-[#090B0E] text-slate-300">
                        <WorkflowIcon className="w-10 h-10 text-[#2563EB] mb-3" />
                        <span className="text-sm font-semibold">{brandName} Blueprint Studio</span>
                      </div>
                    )}
                    <div className="absolute inset-x-0 bottom-0 p-5 bg-gradient-to-t from-[#090B0E]/90 via-[#090B0E]/45 to-transparent">
                      <div className="flex items-center justify-between text-xs text-slate-200 font-mono">
                        <span>{brandName} Blueprint Studio</span>
                        <span>Webhook · Schedule · AI · Ledger</span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Mission + Quantitative Ledger Strip */}
            {(showCompanyMission && companyMission) || showMetrics ? (
              <div className="mt-12 rounded-xl border border-slate-200 dark:border-[#1D222E] bg-white dark:bg-[#101318] overflow-hidden">
                {showCompanyMission && companyMission && (
                  <div className="px-6 py-6 flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 dark:border-[#1D222E]">
                    <div className="space-y-1.5 max-w-4xl">
                      <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#2563EB] dark:text-[#60A5FA]">
                        {t('home.mission.label')}
                      </div>
                      <p className="text-base md:text-lg font-display font-medium text-slate-900 dark:text-slate-100 leading-relaxed">
                        {companyMission}
                      </p>
                    </div>
                    {showAboutPage && (
                      <button
                        type="button"
                        onClick={navigateAboutPage}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <span>{t('home.nav.about')} {brandName}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}

                {showMetrics && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-[#1D222E]">
                    <div className="px-6 py-5">
                      <div className="font-mono text-[11px] text-slate-400 dark:text-slate-500 uppercase tracking-wider">
                        01 · Runtime Registry
                      </div>
                      <div className="mt-1.5 text-3xl font-bold font-display text-slate-950 dark:text-white tabular-nums">
                        {connectorCount}+
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                        {t('home.metrics.connectors')}
                      </div>
                    </div>
                    <div className="px-6 py-5">
                      <div className="font-mono text-[11px] text-slate-400 dark:text-slate-500 uppercase tracking-wider">
                        02 · Blueprint Catalog
                      </div>
                      <div className="mt-1.5 text-3xl font-bold font-display text-slate-950 dark:text-white tabular-nums">
                        {WORKFLOW_TEMPLATES.length}
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                        {t('home.metrics.templates')}
                      </div>
                    </div>
                    <div className="px-6 py-5">
                      <div className="font-mono text-[11px] text-slate-400 dark:text-slate-500 uppercase tracking-wider">
                        03 · Interface Locales
                      </div>
                      <div className="mt-1.5 text-3xl font-bold font-display text-slate-950 dark:text-white tabular-nums">
                        {languages.length}
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                        {t('home.metrics.languages')}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : null}
          </section>

          {/* Capabilities & Deterministic Execution Strip */}
          {showCapabilities && (
            <section
              id="capabilities"
              className="max-w-7xl mx-auto px-6 py-12 border-t border-slate-200 dark:border-[#1B202C] scroll-mt-20 space-y-8"
            >
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
                <div className="max-w-2xl space-y-1.5">
                  <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#2563EB] dark:text-[#60A5FA]">
                    Architecture
                  </div>
                  <h2 className="text-2xl font-bold font-display tracking-tight text-slate-950 dark:text-white">
                    {t('home.sections.capabilities_title')}
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    {t('home.sections.capabilities_sub')}
                  </p>
                </div>

                {/* Deterministic Pipeline Rhythm */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 lg:max-w-xl w-full">
                  {BLUEPRINT_STAGES.map((stage) => (
                    <div
                      key={stage.index}
                      className="px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-[#1D222E] bg-white dark:bg-[#101318]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-semibold text-[#2563EB] dark:text-[#60A5FA]">
                          {stage.index}
                        </span>
                        <ArrowRight className="w-3 h-3 text-slate-400" />
                      </div>
                      <div className="mt-1 text-xs font-semibold text-slate-900 dark:text-white">
                        {stage.label}
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                        {stage.detail}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-px bg-slate-200 dark:bg-[#1D222E] border border-slate-200 dark:border-[#1D222E] rounded-xl overflow-hidden">
                <div className="md:col-span-7 p-7 bg-white dark:bg-[#101318] space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA]">01.</span>
                    <WorkflowIcon className="w-5 h-5 text-[#2563EB] dark:text-[#60A5FA]" />
                  </div>
                  <h3 className="text-base font-semibold font-display text-slate-950 dark:text-white">
                    {t('home.sections.cap_01_title')}
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    {t('home.sections.cap_01_desc')}
                  </p>
                </div>

                <div className="md:col-span-5 p-7 bg-white dark:bg-[#101318] space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-400">02.</span>
                    <Server className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                  </div>
                  <h3 className="text-base font-semibold font-display text-slate-950 dark:text-white">
                    {t('home.sections.cap_02_title')}
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    {t('home.sections.cap_02_desc')}
                  </p>
                </div>

                <div className="md:col-span-5 p-7 bg-white dark:bg-[#101318] space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA]">03.</span>
                    <Wrench className="w-5 h-5 text-[#2563EB] dark:text-[#60A5FA]" />
                  </div>
                  <h3 className="text-base font-semibold font-display text-slate-950 dark:text-white">
                    {t('home.sections.cap_03_title')}
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    {t('home.sections.cap_03_desc')}
                  </p>
                </div>

                <div className="md:col-span-7 p-7 bg-white dark:bg-[#101318] space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-semibold text-sky-600 dark:text-sky-400">04.</span>
                    <BarChart3 className="w-5 h-5 text-sky-600 dark:text-sky-400" />
                  </div>
                  <h3 className="text-base font-semibold font-display text-slate-950 dark:text-white">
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
              className="max-w-7xl mx-auto px-6 py-12 border-t border-slate-200 dark:border-[#1B202C] scroll-mt-20"
            >
              <div className={`grid grid-cols-1 ${showPipelineImage ? 'lg:grid-cols-12' : ''} gap-8 items-stretch`}>
                {showPipelineImage && (
                  <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-[#222836] bg-[#090B0E] overflow-hidden relative flex flex-col">
                    {!pipelineImgError ? (
                      <img
                        src={pipelineSrc}
                        alt={`${brandName} distributed pipeline modules`}
                        referrerPolicy="no-referrer"
                        onError={() => setPipelineImgError(true)}
                        className="w-full h-full object-cover aspect-4/3 lg:aspect-auto flex-1"
                      />
                    ) : (
                      <div className="w-full h-full min-h-[280px] flex flex-col items-center justify-center p-8 text-slate-300 flex-1">
                        <Cpu className="w-10 h-10 text-[#2563EB] mb-3" />
                        <span className="text-sm font-semibold">{brandName} Pipeline Engine</span>
                      </div>
                    )}
                    <div className="px-4 py-3 border-t border-white/10 bg-[#090B0E]/90 flex items-center justify-between text-[11px] font-mono text-slate-300">
                      <span>Deterministic Node Mesh</span>
                      <span className="text-[#60A5FA]">Server-Side Runtime</span>
                    </div>
                  </div>
                )}

                <div className={`${showPipelineImage ? 'lg:col-span-7' : ''} flex flex-col justify-between space-y-6`}>
                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#2563EB] dark:text-[#60A5FA]">
                        Connector Matrix
                      </div>
                      <h2 className="text-2xl font-bold font-display tracking-tight text-slate-950 dark:text-white">
                        {t('home.sections.integrations_title')}
                      </h2>
                      <p className="text-sm text-slate-600 dark:text-slate-400 max-w-2xl leading-relaxed">
                        {t('home.sections.integrations_sub')}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg border border-slate-200 dark:border-[#1D222E] bg-white dark:bg-[#101318] w-fit max-w-full overflow-x-auto">
                      {INTEGRATION_TABS.map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setActiveCategory(tab.id)}
                          className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            activeCategory === tab.id
                              ? 'bg-[#2563EB] text-white'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-px bg-slate-200 dark:bg-[#1D222E] border border-slate-200 dark:border-[#1D222E] rounded-xl overflow-hidden">
                      {visibleIntegrations.map((item) => (
                        <div
                          key={item.id}
                          className="p-4 bg-white dark:bg-[#101318] space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white min-w-0">
                              <span className="shrink-0">{item.icon}</span>
                              <span className="truncate">{item.name}</span>
                            </div>
                            <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500 whitespace-nowrap shrink-0">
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

                  <div className="pt-3 flex items-center justify-between gap-4 border-t border-slate-200 dark:border-[#1B202C]">
                    <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      Browse and configure all {connectorCount}+ nodes inside the workflow editor.
                    </span>
                    <button
                      type="button"
                      onClick={() => (currentUser ? onEnterWorkspace() : onOpenAuth('register'))}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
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

      <footer className="border-t border-slate-200 dark:border-[#1B202C] bg-white dark:bg-[#0B0D11]">
        <div className="max-w-7xl mx-auto px-6 py-8 space-y-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
            <div className="flex items-center gap-3">
              <span className="font-bold font-display text-slate-900 dark:text-white">{brandName}</span>
              <span aria-hidden="true">·</span>
              <span>{footerRights}</span>
            </div>

            <div className="flex items-center gap-5">
              {showCapabilities && (
                <button
                  type="button"
                  onClick={() => navigateHomeSection('capabilities')}
                  className="hover:text-slate-950 dark:hover:text-white whitespace-nowrap cursor-pointer"
                >
                  {t('home.nav.platform')}
                </button>
              )}
              {showIntegrations && (
                <button
                  type="button"
                  onClick={() => navigateHomeSection('integrations')}
                  className="hover:text-slate-950 dark:hover:text-white whitespace-nowrap cursor-pointer"
                >
                  {t('home.nav.integrations')}
                </button>
              )}
              {showAboutPage && (
                <button
                  type="button"
                  onClick={navigateAboutPage}
                  className="hover:text-slate-950 dark:hover:text-white whitespace-nowrap cursor-pointer"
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
                className="inline-flex items-center gap-1.5 hover:text-slate-950 dark:hover:text-white cursor-pointer whitespace-nowrap"
              >
                {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                <span>{darkMode ? 'Light' : 'Dark'}</span>
              </button>
            </div>
          </div>

          {showContactInfo &&
            (websiteSettings?.contactEmail || websiteSettings?.contactPhone || websiteSettings?.contactAddress) && (
              <div className="pt-3 border-t border-slate-100 dark:border-[#161B24] flex flex-wrap items-center gap-5 text-xs text-slate-500 dark:text-slate-400">
                {websiteSettings?.contactEmail && (
                  <a
                    href={`mailto:${websiteSettings.contactEmail}`}
                    className="inline-flex items-center gap-1.5 hover:text-slate-950 dark:hover:text-white"
                  >
                    <Mail className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                    <span>{websiteSettings.contactEmail}</span>
                  </a>
                )}
                {websiteSettings?.contactPhone && (
                  <span className="inline-flex items-center gap-1.5 font-mono">
                    <Phone className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                    <span>{websiteSettings.contactPhone}</span>
                  </span>
                )}
                {websiteSettings?.contactAddress && (
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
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
