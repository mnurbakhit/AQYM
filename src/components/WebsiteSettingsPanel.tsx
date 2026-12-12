import React, { useEffect, useState } from 'react';
import {
  Building2,
  Compass,
  Eye,
  EyeOff,
  Globe,
  Image as ImageIcon,
  Loader2,
  Mail,
  MapPin,
  Moon,
  Phone,
  Plus,
  Save,
  Search,
  Sparkles,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import { AboutHighlightItem, WebsitePlatformSettings } from '../types/workflow';

interface WebsiteSettingsPanelProps {
  settings: WebsitePlatformSettings;
  busy: boolean;
  onSave: (websiteSettings: WebsitePlatformSettings) => Promise<void>;
}

const DEFAULT_WEBSITE_DRAFT: WebsitePlatformSettings = {
  platformName: 'A2U',
  siteTitle: 'A2U — Visual Workflow Automation',
  logoUrl: '',
  logoLightUrl: '',
  logoDarkUrl: '',
  faviconUrl: '',
  heroImageUrl: '/src/assets/images/aqym_platform_hero_1796588414262.jpg',
  pipelineImageUrl: '/src/assets/images/aqym_cloud_pipeline_1796588415060.jpg',
  seoDescription:
    'A2U visual workflow automation platform with live webhooks, background scheduling, multi-LLM AI nodes, automated error repair, and 5-language support.',
  seoKeywords: 'workflow automation, AI agents, webhooks, scheduled pipelines, QPay integration',
  ogImageUrl: '',
  contactEmail: '',
  contactPhone: '',
  contactAddress: '',
  footerText: 'A2U Visual Automation Platform',
  companyMission:
    'Our mission is to empower every team to automate complex APIs, AI models, and everyday business operations from one dependable canvas.',
  aboutHeadline: 'Built to make resilient cloud automation effortless for growing teams.',
  aboutSubtitle:
    'A2U brings visual node orchestration, frontier AI providers, local payment rails, and continuous background execution into one cohesive platform.',
  aboutStory:
    'Teams shouldn’t have to stitch together brittle scripts, scattered cron jobs, and disconnected API glue just to run reliable daily operations.\n\nWe created A2U so engineers, operators, and product builders can inspect every JSON step visually, connect both global LLMs and regional merchant gateways like QPay, and let published workflows execute continuously on the server.',
  aboutFoundedYear: '2025',
  aboutHeadquarters: 'Ulaanbaatar & Global Cloud',
  aboutTeamNote:
    'Engineered by builders focused on clean developer ergonomics, transparent execution logs, and regional payment readiness.',
  aboutImageUrl: '/src/assets/images/aqym_cloud_pipeline_1796588415060.jpg',
  aboutHighlights: [
    {
      title: '01. Transparent Execution',
      description: 'Inspect live inputs, outputs, timings, and errors for every single workflow node without guesswork.',
    },
    {
      title: '02. Multi-Provider AI Choice',
      description: 'Pair built-in Gemini workflows with OpenAI, Anthropic Claude, DeepSeek, Grok, and custom credentials.',
    },
    {
      title: '03. Local & Global Integrations',
      description: 'Bridge messaging bots, CRMs, developer tools, and regional QPay/Stripe/PayPal checkout hooks in one flow.',
    },
  ],
  showLogo: true,
  showFavicon: true,
  showHeroImage: true,
  showPipelineImage: true,
  showSeoMeta: true,
  showContactInfo: true,
  showCompanyMission: true,
  showAboutPage: true,
  showAboutImage: true,
  showMetrics: true,
  showCapabilities: true,
  showIntegrations: true,
  showPlans: true,
  showLanguageSwitcher: true,
};

export const WebsiteSettingsPanel: React.FC<WebsiteSettingsPanelProps> = ({
  settings,
  busy,
  onSave,
}) => {
  const [draft, setDraft] = useState<WebsitePlatformSettings>({
    ...DEFAULT_WEBSITE_DRAFT,
    ...settings,
    aboutHighlights:
      Array.isArray(settings?.aboutHighlights) && settings.aboutHighlights.length > 0
        ? settings.aboutHighlights
        : DEFAULT_WEBSITE_DRAFT.aboutHighlights,
  });
  const [uploadError, setUploadError] = useState<string | null>(null);

  useEffect(() => {
    setDraft({
      ...DEFAULT_WEBSITE_DRAFT,
      ...settings,
      aboutHighlights:
        Array.isArray(settings?.aboutHighlights) && settings.aboutHighlights.length > 0
          ? settings.aboutHighlights
          : DEFAULT_WEBSITE_DRAFT.aboutHighlights,
    });
  }, [settings]);

  const [draggingField, setDraggingField] = useState<'logoLightUrl' | 'logoDarkUrl' | null>(null);

  const handleImageFile = (
    field:
      | 'logoUrl'
      | 'logoLightUrl'
      | 'logoDarkUrl'
      | 'faviconUrl'
      | 'heroImageUrl'
      | 'pipelineImageUrl'
      | 'ogImageUrl'
      | 'aboutImageUrl',
    file?: File
  ) => {
    if (!file) return;
    setUploadError(null);
    const allowedMime = ['image/png', 'image/jpeg', 'image/webp', 'image/x-icon', 'image/vnd.microsoft.icon'];
    if (!allowedMime.includes(file.type.toLowerCase())) {
      setUploadError('Please upload a PNG, JPG, WEBP, or ICO image file (SVG is blocked for XSS safety).');
      return;
    }
    if (file.size > 400 * 1024) {
      setUploadError('Image size must be 400 KB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const dataUrl = reader.result as string;
        setDraft((prev) => {
          const next = { ...prev, [field]: dataUrl };
          if (field === 'logoLightUrl' || field === 'logoDarkUrl') {
            next.logoUrl = next.logoLightUrl || next.logoDarkUrl || '';
          }
          return next;
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleClearLogoVariant = (variant: 'logoLightUrl' | 'logoDarkUrl') => {
    setDraft((prev) => {
      const next = { ...prev, [variant]: '' };
      if (!next.logoLightUrl && !next.logoDarkUrl) {
        next.logoUrl = '';
      } else {
        next.logoUrl = next.logoLightUrl || next.logoDarkUrl || '';
      }
      return next;
    });
  };

  const updateHighlight = (index: number, patch: Partial<AboutHighlightItem>) => {
    setDraft((prev) => ({
      ...prev,
      aboutHighlights: prev.aboutHighlights.map((item, idx) =>
        idx === index ? { ...item, ...patch } : item
      ),
    }));
  };

  const addHighlight = () => {
    setDraft((prev) => {
      if (prev.aboutHighlights.length >= 6) return prev;
      const nextNum = String(prev.aboutHighlights.length + 1).padStart(2, '0');
      return {
        ...prev,
        aboutHighlights: [
          ...prev.aboutHighlights,
          { title: `${nextNum}. Core Pillar`, description: '' },
        ],
      };
    });
  };

  const removeHighlight = (index: number) => {
    setDraft((prev) => ({
      ...prev,
      aboutHighlights: prev.aboutHighlights.filter((_, idx) => idx !== index),
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUploadError(null);
    await onSave(draft);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {uploadError && (
        <div className="p-3 rounded-lg border border-red-500/35 bg-red-500/10 text-xs text-red-600 dark:text-red-400">
          {uploadError}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Brand Identity, Logo, Favicon, Homepage Media, Contact */}
        <div className="lg:col-span-7 space-y-5">
          <div className="p-5 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] space-y-5">
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 dark:border-[#202636] pb-3">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Globe className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA]" />
                <span>Website Branding, Logo & Homepage Media</span>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 cursor-pointer"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>Save Website Settings</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Platform Name
                </label>
                <input
                  type="text"
                  maxLength={60}
                  value={draft.platformName}
                  onChange={(e) => setDraft((p) => ({ ...p, platformName: e.target.value }))}
                  placeholder="A2U"
                  className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Browser Tab Title
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={draft.siteTitle}
                  onChange={(e) => setDraft((p) => ({ ...p, siteTitle: e.target.value }))}
                  placeholder="A2U — Visual Workflow Automation"
                  className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D]"
                />
              </div>
            </div>

            {/* Company Mission (One Sentence on Home Page) */}
            <div className="p-3.5 rounded-lg border border-slate-200 dark:border-[#242B3A] bg-slate-50/70 dark:bg-[#0D1017] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <Compass className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                  Home Page Company Mission (One Sentence)
                </span>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-medium cursor-pointer text-slate-600 dark:text-slate-300">
                  {draft.showCompanyMission ? (
                    <Eye className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <EyeOff className="w-3.5 h-3.5 text-slate-400" />
                  )}
                  <input
                    type="checkbox"
                    checked={draft.showCompanyMission}
                    onChange={(e) => setDraft((p) => ({ ...p, showCompanyMission: e.target.checked }))}
                    className="w-3.5 h-3.5 accent-[#2563EB]"
                  />
                  <span>{draft.showCompanyMission ? 'Shown' : 'Hidden'}</span>
                </label>
              </div>
              <input
                type="text"
                maxLength={280}
                value={draft.companyMission}
                onChange={(e) => setDraft((p) => ({ ...p, companyMission: e.target.value }))}
                placeholder="Our mission is to empower every team to automate complex APIs, AI models, and everyday operations."
                className="w-full px-3 py-2 text-xs rounded-lg bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D]"
              />
            </div>

            {/* Brand Logo Uploader (Light & Dark Mode) */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-[#242B3A] bg-slate-50/70 dark:bg-[#0D1017] space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                    <ImageIcon className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                    Brand Logo (Light & Dark Mode)
                  </span>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Upload separate logos for light and dark themes (PNG / JPG / WEBP, max 400 KB). Automatically switches with the active theme.
                  </p>
                </div>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-medium cursor-pointer text-slate-600 dark:text-slate-300">
                  {draft.showLogo ? (
                    <Eye className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <EyeOff className="w-3.5 h-3.5 text-slate-400" />
                  )}
                  <input
                    type="checkbox"
                    checked={draft.showLogo}
                    onChange={(e) => setDraft((p) => ({ ...p, showLogo: e.target.checked }))}
                    className="w-3.5 h-3.5 accent-[#2563EB]"
                  />
                  <span>{draft.showLogo ? 'Shown' : 'Hidden'}</span>
                </label>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {(
                  [
                    {
                      field: 'logoLightUrl' as const,
                      title: 'Light Mode Logo',
                      subtitle: 'Shown on light backgrounds',
                      isDarkPreview: false,
                    },
                    {
                      field: 'logoDarkUrl' as const,
                      title: 'Dark Mode Logo',
                      subtitle: 'Shown on dark backgrounds',
                      isDarkPreview: true,
                    },
                  ] as const
                ).map((variant) => {
                  const rawValue = draft[variant.field] || '';
                  const effectivePreview = rawValue || (!draft.logoLightUrl && !draft.logoDarkUrl ? draft.logoUrl : '');
                  const isDragging = draggingField === variant.field;
                  return (
                    <div
                      key={variant.field}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDraggingField(variant.field);
                      }}
                      onDragLeave={() => setDraggingField((cur) => (cur === variant.field ? null : cur))}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDraggingField(null);
                        handleImageFile(variant.field, e.dataTransfer.files?.[0]);
                      }}
                      className={`rounded-xl border p-3 space-y-2.5 transition-colors ${
                        isDragging
                          ? 'border-[#2563EB] bg-[#2563EB]/5'
                          : 'border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          {variant.isDarkPreview ? (
                            <Moon className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                          ) : (
                            <Sun className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                          )}
                          <div>
                            <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                              {variant.title}
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400">
                              {variant.subtitle}
                            </div>
                          </div>
                        </div>
                        {(rawValue || effectivePreview) && (
                          <button
                            type="button"
                            onClick={() => handleClearLogoVariant(variant.field)}
                            className="text-[11px] font-medium text-slate-400 hover:text-red-500 cursor-pointer"
                          >
                            Clear
                          </button>
                        )}
                      </div>

                      {/* Live theme-matched preview box */}
                      <label
                        className={`flex flex-col items-center justify-center h-20 rounded-lg border border-dashed px-3 transition-colors cursor-pointer ${
                          variant.isDarkPreview
                            ? 'bg-[#0D1017] border-[#2C3548] hover:border-[#2563EB] text-slate-400'
                            : 'bg-white border-slate-300 hover:border-[#2563EB] text-slate-500'
                        }`}
                      >
                        {effectivePreview ? (
                          <img
                            src={effectivePreview}
                            alt={variant.title}
                            className="max-h-12 max-w-full object-contain"
                          />
                        ) : (
                          <div className="flex flex-col items-center gap-1 text-center">
                            <Upload className="w-4 h-4 opacity-70" />
                            <span className="text-[11px] font-medium">Drop or click to upload</span>
                          </div>
                        )}
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={(e) => {
                            handleImageFile(variant.field, e.target.files?.[0]);
                            e.target.value = '';
                          }}
                          className="hidden"
                        />
                      </label>

                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={rawValue}
                          onChange={(e) => {
                            const val = e.target.value;
                            setDraft((p) => {
                              const next = { ...p, [variant.field]: val };
                              next.logoUrl = next.logoLightUrl || next.logoDarkUrl || '';
                              return next;
                            });
                          }}
                          placeholder="https://... or upload logo"
                          className="flex-1 min-w-0 px-2.5 py-1.5 text-[11px] rounded-md bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D]"
                        />
                        <label className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017] text-[11px] font-medium hover:border-[#2563EB] cursor-pointer shrink-0">
                          <Upload className="w-3 h-3" />
                          <span>Upload</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            onChange={(e) => {
                              handleImageFile(variant.field, e.target.files?.[0]);
                              e.target.value = '';
                            }}
                            className="hidden"
                          />
                        </label>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Other Media fields with Show/Hide & Upload */}
            {(
              [
                {
                  field: 'faviconUrl' as const,
                  showKey: 'showFavicon' as const,
                  label: 'Browser Favicon (ICO / PNG)',
                  placeholder: 'https://... or upload favicon',
                },
                {
                  field: 'heroImageUrl' as const,
                  showKey: 'showHeroImage' as const,
                  label: 'Homepage Hero Image',
                  placeholder: '/src/assets/images/... or https://...',
                },
                {
                  field: 'pipelineImageUrl' as const,
                  showKey: 'showPipelineImage' as const,
                  label: 'Homepage Pipeline Showcase Image',
                  placeholder: '/src/assets/images/... or https://...',
                },
              ] as const
            ).map((media) => (
              <div
                key={media.field}
                className="p-3.5 rounded-lg border border-slate-200 dark:border-[#242B3A] bg-slate-50/70 dark:bg-[#0D1017] space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                    <ImageIcon className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                    {media.label}
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-medium cursor-pointer text-slate-600 dark:text-slate-300">
                    {draft[media.showKey] ? (
                      <Eye className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <EyeOff className="w-3.5 h-3.5 text-slate-400" />
                    )}
                    <input
                      type="checkbox"
                      checked={draft[media.showKey]}
                      onChange={(e) => setDraft((p) => ({ ...p, [media.showKey]: e.target.checked }))}
                      className="w-3.5 h-3.5 accent-[#2563EB]"
                    />
                    <span>{draft[media.showKey] ? 'Shown' : 'Hidden'}</span>
                  </label>
                </div>

                <div className="flex items-center gap-2">
                  {draft[media.field] && (
                    <img
                      src={draft[media.field]}
                      alt={media.label}
                      className="w-10 h-10 rounded-md object-cover border border-slate-200 dark:border-[#262D3D] shrink-0 bg-white dark:bg-[#141821]"
                    />
                  )}
                  <input
                    type="text"
                    value={draft[media.field]}
                    onChange={(e) => setDraft((p) => ({ ...p, [media.field]: e.target.value }))}
                    placeholder={media.placeholder}
                    className="flex-1 px-2.5 py-1.5 text-xs rounded-md bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D]"
                  />
                  <label className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] text-[11px] font-medium hover:border-[#2563EB] cursor-pointer shrink-0">
                    <Upload className="w-3 h-3" />
                    <span>Upload</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/x-icon"
                      onChange={(e) => handleImageFile(media.field, e.target.files?.[0])}
                      className="hidden"
                    />
                  </label>
                  {draft[media.field] && (
                    <button
                      type="button"
                      onClick={() => setDraft((p) => ({ ...p, [media.field]: '' }))}
                      className="text-[11px] text-slate-400 hover:text-red-500 px-1 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
            ))}

            {/* Contact & Footer */}
            <div className="pt-2 border-t border-slate-100 dark:border-[#202636] space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Contact Information & Footer
                </span>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-medium cursor-pointer text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={draft.showContactInfo}
                    onChange={(e) => setDraft((p) => ({ ...p, showContactInfo: e.target.checked }))}
                    className="w-3.5 h-3.5 accent-[#2563EB]"
                  />
                  <span>Show Contact Info on Website</span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="inline-flex items-center gap-1 text-[11px] text-slate-500 mb-1">
                    <Mail className="w-3 h-3" /> Contact Email
                  </label>
                  <input
                    type="email"
                    value={draft.contactEmail}
                    onChange={(e) => setDraft((p) => ({ ...p, contactEmail: e.target.value }))}
                    placeholder="support@a2u.mn"
                    className="w-full px-3 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D]"
                  />
                </div>
                <div>
                  <label className="inline-flex items-center gap-1 text-[11px] text-slate-500 mb-1">
                    <Phone className="w-3 h-3" /> Contact Phone Number
                  </label>
                  <input
                    type="text"
                    value={draft.contactPhone}
                    onChange={(e) => setDraft((p) => ({ ...p, contactPhone: e.target.value }))}
                    placeholder="+976 7700 0000"
                    className="w-full px-3 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D]"
                  />
                </div>
                <div>
                  <label className="inline-flex items-center gap-1 text-[11px] text-slate-500 mb-1">
                    <MapPin className="w-3 h-3" /> Office Address / Support Hours
                  </label>
                  <input
                    type="text"
                    value={draft.contactAddress}
                    onChange={(e) => setDraft((p) => ({ ...p, contactAddress: e.target.value }))}
                    placeholder="Ulaanbaatar, Sukhbaatar District"
                    className="w-full px-3 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Footer Tagline</label>
                  <input
                    type="text"
                    value={draft.footerText}
                    onChange={(e) => setDraft((p) => ({ ...p, footerText: e.target.value }))}
                    placeholder="A2U Visual Automation Platform"
                    className="w-full px-3 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D]"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Admin Editable About Page Configuration */}
          <div className="p-5 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] space-y-4">
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 dark:border-[#202636] pb-3">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Building2 className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA]" />
                <span>About Page Content (Admin Editable)</span>
              </div>
              <label className="inline-flex items-center gap-1.5 text-[11px] font-medium cursor-pointer text-slate-600 dark:text-slate-300">
                {draft.showAboutPage ? (
                  <Eye className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <EyeOff className="w-3.5 h-3.5 text-slate-400" />
                )}
                <input
                  type="checkbox"
                  checked={draft.showAboutPage}
                  onChange={(e) => setDraft((p) => ({ ...p, showAboutPage: e.target.checked }))}
                  className="w-3.5 h-3.5 accent-[#2563EB]"
                />
                <span>{draft.showAboutPage ? 'Page Visible' : 'Page Hidden'}</span>
              </label>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  About Page Headline
                </label>
                <input
                  type="text"
                  maxLength={180}
                  value={draft.aboutHeadline}
                  onChange={(e) => setDraft((p) => ({ ...p, aboutHeadline: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  About Subtitle
                </label>
                <textarea
                  rows={2}
                  maxLength={320}
                  value={draft.aboutSubtitle}
                  onChange={(e) => setDraft((p) => ({ ...p, aboutSubtitle: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Founded Year
                  </label>
                  <input
                    type="text"
                    maxLength={20}
                    value={draft.aboutFoundedYear}
                    onChange={(e) => setDraft((p) => ({ ...p, aboutFoundedYear: e.target.value }))}
                    placeholder="2025"
                    className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Headquarters / Region
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={draft.aboutHeadquarters}
                    onChange={(e) => setDraft((p) => ({ ...p, aboutHeadquarters: e.target.value }))}
                    placeholder="Ulaanbaatar & Global Cloud"
                    className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Company Story
                </label>
                <textarea
                  rows={4}
                  maxLength={3000}
                  value={draft.aboutStory}
                  onChange={(e) => setDraft((p) => ({ ...p, aboutStory: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] leading-relaxed"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Team & Engineering Focus Note
                </label>
                <input
                  type="text"
                  maxLength={360}
                  value={draft.aboutTeamNote}
                  onChange={(e) => setDraft((p) => ({ ...p, aboutTeamNote: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D]"
                />
              </div>

              {/* About Banner Image */}
              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-[#242B3A] bg-slate-50/70 dark:bg-[#0D1017] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                    <ImageIcon className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                    About Page Feature Image
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-medium cursor-pointer text-slate-600 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={draft.showAboutImage}
                      onChange={(e) => setDraft((p) => ({ ...p, showAboutImage: e.target.checked }))}
                      className="w-3.5 h-3.5 accent-[#2563EB]"
                    />
                    <span>{draft.showAboutImage ? 'Shown' : 'Hidden'}</span>
                  </label>
                </div>
                <div className="flex items-center gap-2">
                  {draft.aboutImageUrl && (
                    <img
                      src={draft.aboutImageUrl}
                      alt="About preview"
                      className="w-10 h-10 rounded-md object-cover border border-slate-200 dark:border-[#262D3D] shrink-0"
                    />
                  )}
                  <input
                    type="text"
                    value={draft.aboutImageUrl}
                    onChange={(e) => setDraft((p) => ({ ...p, aboutImageUrl: e.target.value }))}
                    placeholder="/src/assets/images/... or https://..."
                    className="flex-1 px-2.5 py-1.5 text-xs rounded-md bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D]"
                  />
                  <label className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] text-[11px] font-medium hover:border-[#2563EB] cursor-pointer shrink-0">
                    <Upload className="w-3 h-3" />
                    <span>Upload</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => handleImageFile('aboutImageUrl', e.target.files?.[0])}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              {/* Editable Core Principles / Highlights */}
              <div className="space-y-2.5 pt-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    About Pillars & Principles ({draft.aboutHighlights.length}/6)
                  </span>
                  {draft.aboutHighlights.length < 6 && (
                    <button
                      type="button"
                      onClick={addHighlight}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-[#262D3D] text-[11px] font-medium hover:border-[#2563EB] hover:text-[#2563EB] dark:hover:text-[#60A5FA] cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add Pillar</span>
                    </button>
                  )}
                </div>

                <div className="space-y-2.5">
                  {draft.aboutHighlights.map((hl, idx) => (
                    <div
                      key={idx}
                      className="p-3 rounded-lg border border-slate-200 dark:border-[#242B3A] bg-slate-50/70 dark:bg-[#0D1017] space-y-2"
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          maxLength={90}
                          value={hl.title}
                          onChange={(e) => updateHighlight(idx, { title: e.target.value })}
                          placeholder="01. Pillar Title"
                          className="flex-1 px-2.5 py-1.5 text-xs font-medium rounded-md bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D]"
                        />
                        <button
                          type="button"
                          onClick={() => removeHighlight(idx)}
                          title="Remove pillar"
                          className="p-1.5 text-slate-400 hover:text-red-500 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <textarea
                        rows={2}
                        maxLength={320}
                        value={hl.description}
                        onChange={(e) => updateHighlight(idx, { description: e.target.value })}
                        placeholder="Describe this core principle or milestone..."
                        className="w-full px-2.5 py-1.5 text-xs rounded-md bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D]"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right: SEO Meta + Homepage Section Visibility Toggles */}
        <div className="lg:col-span-5 space-y-5">
          <div className="p-5 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-[#202636] pb-3">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Search className="w-4 h-4 text-sky-500" />
                <span>SEO Meta & OpenGraph Tags</span>
              </div>
              <label className="inline-flex items-center gap-1.5 text-[11px] font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.showSeoMeta}
                  onChange={(e) => setDraft((p) => ({ ...p, showSeoMeta: e.target.checked }))}
                  className="w-3.5 h-3.5 accent-[#2563EB]"
                />
                <span>{draft.showSeoMeta ? 'Active' : 'Hidden'}</span>
              </label>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Meta Description
              </label>
              <textarea
                rows={3}
                maxLength={320}
                value={draft.seoDescription}
                onChange={(e) => setDraft((p) => ({ ...p, seoDescription: e.target.value }))}
                className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                SEO Keywords (comma-separated)
              </label>
              <input
                type="text"
                maxLength={240}
                value={draft.seoKeywords}
                onChange={(e) => setDraft((p) => ({ ...p, seoKeywords: e.target.value }))}
                className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Social Share (OG) Image URL (optional)
              </label>
              <input
                type="text"
                value={draft.ogImageUrl}
                onChange={(e) => setDraft((p) => ({ ...p, ogImageUrl: e.target.value }))}
                placeholder="Defaults to Hero Image if blank"
                className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D]"
              />
            </div>

            {/* Search Snippet Preview */}
            <div className="p-3.5 rounded-lg border border-slate-200 dark:border-[#242B3A] bg-slate-50 dark:bg-[#0D1017] space-y-1">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">
                Search Engine Preview
              </div>
              <div className="text-xs font-semibold text-sky-600 dark:text-sky-400 truncate">
                {draft.siteTitle || draft.platformName}
              </div>
              <div className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2">
                {draft.seoDescription}
              </div>
            </div>
          </div>

          <div className="p-5 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold border-b border-slate-100 dark:border-[#202636] pb-3">
              <Sparkles className="w-4 h-4 text-emerald-500" />
              <span>Website Sections & Page Visibility</span>
            </div>

            {(
              [
                ['showCompanyMission', 'Show Company Mission on Home Page'],
                ['showAboutPage', 'Enable Public About Page & Navigation Link'],
                ['showLanguageSwitcher', 'Show Hero Language Switcher'],
                ['showMetrics', 'Show Platform KPI Counters (Connectors / Templates / Languages)'],
                ['showCapabilities', 'Show Core Capabilities Section'],
                ['showIntegrations', 'Show Connector Showcase & Pipeline Split'],
                ['showPlans', 'Show Usage Plans & Checkout Section'],
              ] as const
            ).map(([key, label]) => (
              <label
                key={key}
                className="flex items-center justify-between gap-3 py-1.5 border-b last:border-b-0 border-slate-100 dark:border-[#202636] cursor-pointer"
              >
                <span className="text-xs text-slate-700 dark:text-slate-300">{label}</span>
                <input
                  type="checkbox"
                  checked={draft[key]}
                  onChange={(e) => setDraft((p) => ({ ...p, [key]: e.target.checked }))}
                  className="w-4 h-4 accent-[#2563EB] cursor-pointer"
                />
              </label>
            ))}

            <div className="pt-2">
              <button
                type="submit"
                disabled={busy}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 cursor-pointer"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>Publish Website Changes</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </form>
  );
};
