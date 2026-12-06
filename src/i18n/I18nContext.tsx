import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { AppLocale, WorkspaceLanguage } from '../types/workflow';
import { recordFreeAiUsage } from '../utils/aiUsage';
import { fetchJsonSafe } from '../utils/apiClient';
import { LANGUAGE_OPTIONS, STATIC_TRANSLATIONS } from './translations';

const LOCALE_STORAGE_KEY = 'aqym_locale_v1';
const AUTO_TRANSLATE_KEY = 'aqym_auto_translate_v1';

interface I18nContextValue {
  locale: AppLocale;
  languages: WorkspaceLanguage[];
  configureLanguages: (custom: WorkspaceLanguage[], defaultLocale: AppLocale) => void;
  setLocale: (next: AppLocale) => void;
  autoTranslate: boolean;
  setAutoTranslate: (val: boolean) => void;
  isTranslating: boolean;
  t: (key: string, fallback?: string) => string;
  tx: (sourceText: string) => string;
  translateTexts: (
    texts: Record<string, string>,
    targetLocale?: AppLocale
  ) => Promise<Record<string, string>>;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [locale, setLocaleState] = useState<AppLocale>(() => {
    const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
    return saved || 'en';
  });

  const [autoTranslate, setAutoTranslateState] = useState<boolean>(() => {
    const saved = localStorage.getItem(AUTO_TRANSLATE_KEY);
    return saved ? saved === 'true' : true;
  });

  const [customLanguages, setCustomLanguages] = useState<WorkspaceLanguage[]>([]);
  const configureLanguages = useCallback((custom: WorkspaceLanguage[], defaultLocale: AppLocale) => {
    setCustomLanguages(custom);
    const available = [...LANGUAGE_OPTIONS, ...custom];
    const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
    setLocaleState(available.find(({ code }) => code === saved)?.code ?? defaultLocale);
  }, []);
  const languages = [...LANGUAGE_OPTIONS, ...customLanguages];
  const customDictionary = customLanguages.find(({ code }) => code === locale)?.translations;

  const [isTranslating, setIsTranslating] = useState(false);
  const [dynamicMap, setDynamicMap] = useState<Record<string, Record<string, string>>>({});

  const setLocale = useCallback((next: AppLocale) => {
    setLocaleState(next);
    localStorage.setItem(LOCALE_STORAGE_KEY, next);
  }, []);

  const setAutoTranslate = useCallback((val: boolean) => {
    setAutoTranslateState(val);
    localStorage.setItem(AUTO_TRANSLATE_KEY, val ? 'true' : 'false');
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const t = useCallback(
    (key: string, fallback?: string) => {
      return customDictionary?.[key] ?? STATIC_TRANSLATIONS[locale]?.[key] ?? STATIC_TRANSLATIONS.en[key] ?? fallback ?? key;
    },
    [locale, customDictionary]
  );

  const tx = useCallback(
    (sourceText: string) => {
      if (!sourceText || locale === 'en') return sourceText;
      return dynamicMap[locale]?.[sourceText] || sourceText;
    },
    [locale, dynamicMap]
  );

  const translateTexts = useCallback(
    async (
      texts: Record<string, string>,
      targetLocale?: AppLocale
    ): Promise<Record<string, string>> => {
      const target = targetLocale || locale;
      if (target === 'en') return texts;

      const currentCache = dynamicMap[target] || {};
      const resolved: Record<string, string> = {};
      const missingPayload: Record<string, string> = {};

      for (const [key, val] of Object.entries(texts)) {
        if (!val || !val.trim()) continue;
        if (currentCache[val]) {
          resolved[key] = currentCache[val];
        } else {
          missingPayload[key] = val;
        }
      }

      if (Object.keys(missingPayload).length === 0) {
        return resolved;
      }

      setIsTranslating(true);
      try {
        const { data } = await fetchJsonSafe<{
          translations?: Record<string, string>;
          usage?: { totalTokens?: number };
          error?: string;
        }>('/api/ai/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ targetLanguage: target, texts: missingPayload }),
        });
        if (!data.translations) {
          throw new Error(data.error || 'Translation request failed');
        }
        if (data.usage?.totalTokens) {
          recordFreeAiUsage('gemini-4-hydrogen', data.usage.totalTokens);
        }

        const newSourceMap: Record<string, string> = {};
        for (const [k, translatedVal] of Object.entries(data.translations)) {
          resolved[k] = translatedVal;
          const orig = missingPayload[k];
          if (orig) newSourceMap[orig] = translatedVal;
        }

        if (Object.keys(newSourceMap).length > 0) {
          setDynamicMap((prev) => ({
            ...prev,
            [target]: {
              ...(prev[target] || {}),
              ...newSourceMap,
            },
          }));
        }
        return resolved;
      } finally {
        setIsTranslating(false);
      }
    },
    [locale, dynamicMap]
  );

  return (
    <I18nContext.Provider
      value={{
        locale,
        languages,
        configureLanguages,
        setLocale,
        autoTranslate,
        setAutoTranslate,
        isTranslating,
        t,
        tx,
        translateTexts,
      }}
    >
      {children}
    </I18nContext.Provider>
  );
};

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used inside I18nProvider');
  return ctx;
}
