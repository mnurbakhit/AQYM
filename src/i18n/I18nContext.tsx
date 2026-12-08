import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppLocale, WorkspaceLanguage } from '../types/workflow';
import { recordFreeAiUsage } from '../utils/aiUsage';
import { fetchJsonSafe, hasApiSessionToken } from '../utils/apiClient';
import { DEFAULT_LOCALE, LANGUAGE_OPTIONS, STATIC_TRANSLATIONS } from './translations';
import { isAlreadyInTargetScript, isNonTranslatableText, translateUiText } from './uiTranslator';

const LOCALE_STORAGE_KEY = 'a2u_locale_v1';
const AUTO_TRANSLATE_KEY = 'a2u_auto_translate_v1';
const TRANSLATABLE_ATTRS = ['placeholder', 'title', 'aria-label', 'alt'] as const;
const SKIP_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'SVG',
  'CODE',
  'PRE',
  'TEXTAREA',
  'INPUT',
  'SELECT',
]);

interface TrackedString {
  source: string;
  rendered: string;
}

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

function isInsideNoTranslate(el: Element | null): boolean {
  let curr: Element | null = el;
  while (curr) {
    if (
      curr.hasAttribute('data-no-translate') ||
      curr.classList.contains('notranslate') ||
      curr.getAttribute('translate') === 'no'
    ) {
      return true;
    }
    curr = curr.parentElement;
  }
  return false;
}

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [locale, setLocaleState] = useState<AppLocale>(() => {
    const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
    return saved || DEFAULT_LOCALE;
  });

  const [autoTranslate, setAutoTranslateState] = useState<boolean>(() => {
    const saved = localStorage.getItem(AUTO_TRANSLATE_KEY);
    return saved ? saved === 'true' : true;
  });

  const [languages, setLanguages] = useState<WorkspaceLanguage[]>(LANGUAGE_OPTIONS);
  const configureLanguages = useCallback((available: WorkspaceLanguage[], defaultLocale: AppLocale) => {
    setLanguages(available);
    const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
    setLocaleState(available.find(({ code }) => code === saved)?.code ?? defaultLocale ?? DEFAULT_LOCALE);
  }, []);

  const customDictionary = useMemo(
    () => languages.find(({ code }) => code === locale)?.translations,
    [languages, locale]
  );

  const [isTranslating, setIsTranslating] = useState(false);
  const [dynamicMap, setDynamicMap] = useState<Record<string, Record<string, string>>>({});

  const mergedDynamic = useMemo(() => {
    const base = dynamicMap[locale];
    if (!customDictionary && !base) return undefined;
    return {
      ...(customDictionary || {}),
      ...(base || {}),
    };
  }, [customDictionary, dynamicMap, locale]);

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
      return (
        customDictionary?.[key] ??
        STATIC_TRANSLATIONS[locale]?.[key] ??
        STATIC_TRANSLATIONS.en[key] ??
        fallback ??
        key
      );
    },
    [locale, customDictionary]
  );

  const tx = useCallback(
    (sourceText: string) => {
      if (!sourceText) return sourceText;
      return translateUiText(sourceText, locale, mergedDynamic).translated;
    },
    [locale, mergedDynamic]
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
        const localAttempt = translateUiText(val, target, currentCache);
        if (localAttempt.matched) {
          resolved[key] = localAttempt.translated;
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
          recordFreeAiUsage('gemini-3.1-flash-lite', data.usage.totalTokens);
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

  // Reactive DOM & attribute translator ensuring 100% live translation across every screen
  const textTrackRef = useRef<WeakMap<Text, TrackedString>>(new WeakMap());
  const attrTrackRef = useRef<WeakMap<Element, Record<string, TrackedString>>>(new WeakMap());
  const titleTrackRef = useRef<TrackedString | null>(null);
  const applyingRef = useRef(false);
  const pendingQueueRef = useRef<Set<string>>(new Set());
  const failedQueueRef = useRef<Set<string>>(new Set());
  const flushTimerRef = useRef<number | null>(null);

  const localeRef = useRef(locale);
  const mergedDynamicRef = useRef(mergedDynamic);
  const autoTranslateRef = useRef(autoTranslate);

  useEffect(() => {
    localeRef.current = locale;
  }, [locale]);

  useEffect(() => {
    mergedDynamicRef.current = mergedDynamic;
  }, [mergedDynamic]);

  useEffect(() => {
    autoTranslateRef.current = autoTranslate;
  }, [autoTranslate]);

  const flushAiQueue = useCallback(() => {
    if (flushTimerRef.current !== null) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    const target = localeRef.current;
    if (target === 'en' || !autoTranslateRef.current || !hasApiSessionToken()) {
      pendingQueueRef.current.clear();
      return;
    }
    const batch = Array.from(pendingQueueRef.current).slice(0, 40);
    if (batch.length === 0) return;
    for (const item of batch) pendingQueueRef.current.delete(item);

    const payload: Record<string, string> = {};
    batch.forEach((phrase, idx) => {
      payload[`k${idx}`] = phrase;
    });

    setIsTranslating(true);
    fetchJsonSafe<{
      translations?: Record<string, string>;
      usage?: { totalTokens?: number };
    }>('/api/ai/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetLanguage: target, texts: payload }),
    })
      .then(({ data }) => {
        if (!data.translations) {
          for (const item of batch) failedQueueRef.current.add(`${target}::${item}`);
          return;
        }
        if (data.usage?.totalTokens) {
          recordFreeAiUsage('gemini-3.1-flash-lite', data.usage.totalTokens);
        }
        const updates: Record<string, string> = {};
        for (const [k, translatedVal] of Object.entries(data.translations)) {
          const orig = payload[k];
          if (orig && translatedVal) {
            updates[orig] = translatedVal;
          }
        }
        if (Object.keys(updates).length > 0) {
          setDynamicMap((prev) => ({
            ...prev,
            [target]: {
              ...(prev[target] || {}),
              ...updates,
            },
          }));
        }
      })
      .catch(() => {
        for (const item of batch) failedQueueRef.current.add(`${target}::${item}`);
      })
      .finally(() => {
        setIsTranslating(false);
        if (pendingQueueRef.current.size > 0) {
          flushTimerRef.current = window.setTimeout(flushAiQueue, 350);
        }
      });
  }, []);

  const scheduleUnmatched = useCallback(
    (phrase: string, target: AppLocale) => {
      if (target === 'en' || !autoTranslateRef.current || !hasApiSessionToken()) return;
      const clean = phrase.trim();
      if (!clean || clean.length < 2 || clean.length > 260) return;
      if (isNonTranslatableText(clean) || isAlreadyInTargetScript(clean, target)) return;
      if (failedQueueRef.current.has(`${target}::${clean}`)) return;
      pendingQueueRef.current.add(clean);
      if (flushTimerRef.current === null) {
        flushTimerRef.current = window.setTimeout(flushAiQueue, 300);
      }
    },
    [flushAiQueue]
  );

  const processTextNode = useCallback(
    (node: Text) => {
      const parent = node.parentElement;
      if (!parent) return;
      const tag = parent.tagName;
      // Allow <OPTION> text nodes inside <SELECT>, skip script/style/code/pre/textarea/svg
      if (tag !== 'OPTION' && SKIP_TAGS.has(tag)) return;
      if (tag === 'OPTION' && isInsideNoTranslate(parent)) return;
      if (tag !== 'OPTION' && isInsideNoTranslate(parent)) return;

      const currentVal = node.nodeValue ?? '';
      if (!currentVal.trim()) return;

      const target = localeRef.current;
      const dict = mergedDynamicRef.current;
      let tracked = textTrackRef.current.get(node);

      if (!tracked) {
        tracked = { source: currentVal, rendered: currentVal };
        textTrackRef.current.set(node, tracked);
      } else if (currentVal !== tracked.rendered) {
        // React updated this node with new canonical text
        tracked.source = currentVal;
        tracked.rendered = currentVal;
      }

      const { translated, matched } = translateUiText(tracked.source, target, dict);
      if (translated !== currentVal) {
        node.nodeValue = translated;
      }
      tracked.rendered = translated;

      if (!matched) {
        scheduleUnmatched(tracked.source, target);
      }
    },
    [scheduleUnmatched]
  );

  const processElementAttrs = useCallback(
    (el: Element) => {
      if (isInsideNoTranslate(el)) return;
      const target = localeRef.current;
      const dict = mergedDynamicRef.current;

      let attrMap = attrTrackRef.current.get(el);
      for (const attr of TRANSLATABLE_ATTRS) {
        if (!el.hasAttribute(attr)) continue;
        const currentVal = el.getAttribute(attr) ?? '';
        if (!currentVal.trim()) continue;

        if (!attrMap) {
          attrMap = {};
          attrTrackRef.current.set(el, attrMap);
        }
        let tracked = attrMap[attr];
        if (!tracked) {
          tracked = { source: currentVal, rendered: currentVal };
          attrMap[attr] = tracked;
        } else if (currentVal !== tracked.rendered) {
          tracked.source = currentVal;
          tracked.rendered = currentVal;
        }

        const { translated, matched } = translateUiText(tracked.source, target, dict);
        if (translated !== currentVal) {
          el.setAttribute(attr, translated);
        }
        tracked.rendered = translated;

        if (!matched) {
          scheduleUnmatched(tracked.source, target);
        }
      }
    },
    [scheduleUnmatched]
  );

  const translateSubtree = useCallback(
    (root: Node) => {
      if (applyingRef.current) return;
      applyingRef.current = true;
      try {
        if (root.nodeType === Node.TEXT_NODE) {
          processTextNode(root as Text);
          return;
        }
        if (root.nodeType === Node.ELEMENT_NODE) {
          const el = root as Element;
          if (isInsideNoTranslate(el)) return;
          processElementAttrs(el);
          const walker = document.createTreeWalker(
            el,
            NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT
          );
          let current: Node | null = walker.nextNode();
          while (current) {
            if (current.nodeType === Node.TEXT_NODE) {
              processTextNode(current as Text);
            } else if (current.nodeType === Node.ELEMENT_NODE) {
              processElementAttrs(current as Element);
            }
            current = walker.nextNode();
          }
        }
      } finally {
        applyingRef.current = false;
      }
    },
    [processElementAttrs, processTextNode]
  );

  // Sync document.title and entire document.body whenever locale or dynamic dictionary updates
  useEffect(() => {
    if (typeof document === 'undefined' || !document.body) return;

    const currentTitle = document.title || '';
    if (currentTitle.trim()) {
      let tracked = titleTrackRef.current;
      if (!tracked || currentTitle !== tracked.rendered) {
        tracked = { source: currentTitle, rendered: currentTitle };
        titleTrackRef.current = tracked;
      }
      const nextTitle = translateUiText(tracked.source, locale, mergedDynamic).translated;
      if (nextTitle !== currentTitle) {
        document.title = nextTitle;
      }
      tracked.rendered = nextTitle;
    }

    translateSubtree(document.body);
  }, [locale, mergedDynamic, translateSubtree]);

  // Observe live DOM changes so modals, drawers, tabs, and async API results translate immediately
  useEffect(() => {
    if (typeof document === 'undefined' || !document.body) return;

    const observer = new MutationObserver((mutations) => {
      if (applyingRef.current) return;
      applyingRef.current = true;
      try {
        for (const m of mutations) {
          if (m.type === 'characterData' && m.target.nodeType === Node.TEXT_NODE) {
            processTextNode(m.target as Text);
          } else if (m.type === 'attributes' && m.target.nodeType === Node.ELEMENT_NODE) {
            processElementAttrs(m.target as Element);
          } else if (m.type === 'childList') {
            m.addedNodes.forEach((added) => {
              if (added.nodeType === Node.TEXT_NODE) {
                processTextNode(added as Text);
              } else if (added.nodeType === Node.ELEMENT_NODE) {
                const el = added as Element;
                if (isInsideNoTranslate(el)) return;
                processElementAttrs(el);
                const walker = document.createTreeWalker(
                  el,
                  NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT
                );
                let node: Node | null = walker.nextNode();
                while (node) {
                  if (node.nodeType === Node.TEXT_NODE) {
                    processTextNode(node as Text);
                  } else if (node.nodeType === Node.ELEMENT_NODE) {
                    processElementAttrs(node as Element);
                  }
                  node = walker.nextNode();
                }
              }
            });
          }
        }
      } finally {
        applyingRef.current = false;
      }
    });

    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...TRANSLATABLE_ATTRS],
    });

    return () => {
      observer.disconnect();
      if (flushTimerRef.current !== null) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
    };
  }, [processElementAttrs, processTextNode]);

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
