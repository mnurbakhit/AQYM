import React, { useState } from 'react';
import { Check, Globe, Languages, Loader2, Sparkles } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { AppLocale } from '../types/workflow';

interface LanguageSelectorProps {
  compact?: boolean;
  onSelectLanguage?: (locale: AppLocale) => Promise<void>;
  onTranslateActiveWorkflow?: (targetLocale: AppLocale) => Promise<void>;
  hasActiveWorkflow?: boolean;
}

export const LanguageSelector: React.FC<LanguageSelectorProps> = ({
  compact = false,
  onSelectLanguage,
  onTranslateActiveWorkflow,
  hasActiveWorkflow = false,
}) => {
  const { languages, locale, setLocale, autoTranslate, setAutoTranslate, isTranslating, t } = useI18n();
  const [open, setOpen] = useState(false);

  const currentLang = languages.find((l) => l.code === locale) || languages[0];

  const handleSelectLanguage = async (code: AppLocale) => {
    setLocale(code);
    void onSelectLanguage?.(code);
    if (autoTranslate && onTranslateActiveWorkflow && hasActiveWorkflow && code !== 'en') {
      await onTranslateActiveWorkflow(code).catch(() => {
        // Ignore silent translation error if key not present
      });
    }
    setOpen(false);
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] hover:border-[#2563EB] text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer whitespace-nowrap ${
          compact ? 'px-2.5 py-1.5' : 'w-full justify-between px-3 py-2'
        }`}
        title={t('lang.title')}
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          {isTranslating ? (
            <Loader2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA] animate-spin shrink-0" />
          ) : (
            <Globe className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA] shrink-0" />
          )}
          <span className="truncate">{compact ? currentLang.short : currentLang.nativeName}</span>
        </span>
        {!compact && (
          <span className="text-[10px] font-mono text-slate-400 shrink-0">
            {currentLang.short}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div
            className={`absolute z-50 w-64 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] shadow-xl p-2 space-y-1.5 ${
              compact ? 'right-0 top-full mt-2' : 'left-0 bottom-full mb-2'
            }`}
          >
            <div className="px-2 py-1 flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <Languages className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                {t('lang.title')}
              </span>
              <span className="text-[10px] font-mono">{languages.length} {t('lang.count')}</span>
            </div>

            <div className="max-h-56 overflow-y-auto space-y-0.5">
              {languages.map((opt) => {
                const selected = opt.code === locale;
                return (
                  <button
                    key={opt.code}
                    type="button"
                    onClick={() => handleSelectLanguage(opt.code)}
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#2563EB]/12 text-[#2563EB] dark:text-[#60A5FA] font-semibold'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191F2C]'
                    }`}
                  >
                    <span>
                      {opt.nativeName}{' '}
                      <span className="text-[11px] text-slate-400 font-normal">
                        ({opt.englishName})
                      </span>
                    </span>
                    {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                );
              })}
            </div>

            <div className="pt-1.5 border-t border-slate-200 dark:border-[#242B3A] space-y-1.5">
              <label className="flex items-center justify-between px-2 py-1 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                <span className="inline-flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-violet-500" />
                  {t('lang.auto_translate')}
                </span>
                <input
                  type="checkbox"
                  checked={autoTranslate}
                  onChange={(e) => setAutoTranslate(e.target.checked)}
                  className="accent-[#2563EB] cursor-pointer"
                />
              </label>

              {onTranslateActiveWorkflow && hasActiveWorkflow && (
                <button
                  type="button"
                  disabled={isTranslating}
                  onClick={async () => {
                    await onTranslateActiveWorkflow(locale);
                    setOpen(false);
                  }}
                  className="w-full py-1.5 px-2.5 rounded-lg text-[11px] font-semibold text-white bg-violet-600 hover:bg-violet-500 disabled:opacity-55 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {isTranslating ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Sparkles className="w-3 h-3" />
                  )}
                  {isTranslating ? t('lang.translating') : t('lang.translate_workflow')}
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
