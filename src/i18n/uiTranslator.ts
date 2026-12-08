import type { AppLocale } from '../types/workflow';
import { MN_PATTERNS, MN_PHRASES, type TranslationPattern } from './mnDictionary';
import { MN_EXTENDED_PHRASES } from './mnDocsDictionary';
import {
  KK_PATTERNS,
  KK_PHRASES,
  RU_PATTERNS,
  RU_PHRASES,
  ZH_PATTERNS,
  ZH_PHRASES,
} from './multiLangDictionary';
import { STATIC_TRANSLATIONS } from './translations';

type PhraseMap = Map<string, string>;

const normalizeLookupKey = (text: string): string =>
  text
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();

function buildLocaleMaps(
  locale: string,
  ...sources: Array<Record<string, string>>
): { exact: PhraseMap; lower: PhraseMap } {
  const exact: PhraseMap = new Map();
  const lower: PhraseMap = new Map();

  // Seed automatically from STATIC_TRANSLATIONS.en -> STATIC_TRANSLATIONS[locale]
  const enStatic = STATIC_TRANSLATIONS.en || {};
  const targetStatic = STATIC_TRANSLATIONS[locale] || {};
  for (const [key, enVal] of Object.entries(enStatic)) {
    const translated = targetStatic[key];
    if (enVal && translated && enVal !== translated) {
      exact.set(enVal, translated);
      const norm = normalizeLookupKey(enVal);
      exact.set(norm, translated);
      lower.set(norm.toLowerCase(), translated);
    }
  }

  for (const dict of sources) {
    for (const [k, v] of Object.entries(dict)) {
      if (!k || !v) continue;
      exact.set(k, v);
      const norm = normalizeLookupKey(k);
      exact.set(norm, v);
      lower.set(norm.toLowerCase(), v);
    }
  }

  return { exact, lower };
}

const LOCALE_MAPS: Record<string, { exact: PhraseMap; lower: PhraseMap }> = {
  mn: buildLocaleMaps('mn', MN_PHRASES, MN_EXTENDED_PHRASES),
  kk: buildLocaleMaps('kk', KK_PHRASES),
  zh: buildLocaleMaps('zh', ZH_PHRASES),
  ru: buildLocaleMaps('ru', RU_PHRASES),
};

const LOCALE_PATTERNS: Record<string, TranslationPattern[]> = {
  mn: MN_PATTERNS,
  kk: KK_PATTERNS,
  zh: ZH_PATTERNS,
  ru: RU_PATTERNS,
};

// Reverse bridge for default Mongolian titles/branding when switching to EN/KK/ZH/RU
const MN_DEFAULT_TO_EN: Record<string, string> = {
  'A2U — Визуал Автоматжуулалтын Платформ': 'A2U — Visual Automation Platform',
  'A2U — Хиймэл оюун ба визуал автоматжуулалтын платформ': 'A2U — AI & Visual Automation Platform',
};

const PROPER_NOUNS_EXACT = new Set([
  'A2U',
  'QPay',
  'HiPay',
  'SocialPay',
  'MonPay',
  'Stripe',
  'PayPal',
  'Twilio',
  'Verify.mn',
  'Gemini',
  'Google Gemini',
  'OpenAI',
  'Claude',
  'Anthropic',
  'DeepSeek',
  'Groq',
  'Mistral',
  'Cohere',
  'xAI',
  'Slack',
  'Telegram',
  'Discord',
  'WhatsApp',
  'GitHub',
  'GitLab',
  'Jira',
  'Linear',
  'Notion',
  'Airtable',
  'HubSpot',
  'Salesforce',
  'Shopify',
  'Zendesk',
  'PostgreSQL',
  'MySQL',
  'MongoDB',
  'Redis',
  'Supabase',
  'Firebase',
  'BigQuery',
  'Snowflake',
  'AWS S3',
  'Cloudflare',
  'SendGrid',
  'Mailgun',
  'Resend',
  'Google Sheets',
  'Google Drive',
  'Gmail',
  'JSON',
  'XML',
  'CSV',
  'HTML',
  'JWT',
  'HMAC',
  'OTP',
  'TOTP',
  '2FA',
  'SMS',
  'URL',
  'API',
  'HTTP',
  'HTTPS',
  'REST',
  'GraphQL',
  'SQL',
  'SSE',
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
  'MNT',
  'USD',
  'EUR',
  'MN',
  'EN',
  'KK',
  'ZH',
  'RU',
  'P95',
  'SEO',
  'OpenGraph',
  'QR',
  'Webhook',
  'Cron',
  'JavaScript',
  'Node.js',
  'TypeScript',
  'OAuth',
  'OAuth 2.0',
  'Bearer',
  'Basic',
  'TLS',
  'SSL',
  'UTF-8',
  'ISO',
  'UTC',
  'English',
  'Монгол',
  'Қазақша',
  '中文',
  'Русский',
]);

const CYRILLIC_RE = /[\u0400-\u04FF]/;
const CJK_RE = /[\u4E00-\u9FFF]/;
const LATIN_WORD_RE = /[A-Za-z]{2,}/;

export function isAlreadyInTargetScript(text: string, locale: AppLocale): boolean {
  if (locale === 'mn' || locale === 'kk' || locale === 'ru') {
    return CYRILLIC_RE.test(text);
  }
  if (locale === 'zh') {
    return CJK_RE.test(text);
  }
  return false;
}

export function isNonTranslatableText(raw: string): boolean {
  const s = raw.trim();
  if (!s) return true;
  if (s.length <= 1) return true;
  if (PROPER_NOUNS_EXACT.has(s)) return true;
  // Must have at least 2 consecutive Latin letters to be English UI text
  if (!LATIN_WORD_RE.test(s)) return true;
  // Pure template expression
  if (/^\{\{[\s\S]*\}\}$/.test(s)) return true;
  // Email address
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return true;
  // URL, domain, or API/file path
  if (/^(https?:\/\/|wss?:\/\/|mailto:|tel:|\/[a-zA-Z0-9_./:-]+|\.[a-zA-Z0-9_./-]+)$/.test(s)) return true;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+\/?$/i.test(s) && !/\s/.test(s)) return true;
  // Masked keys/secrets or tokens
  if (/^[•*]{3,}/.test(s) || /^(sk|pk|rk|whsec|ghp|xoxb|AIza)[_-]?[A-Za-z0-9_-]{4,}$/i.test(s)) return true;
  // ISO timestamp, UUID, hex color/hash, version tag
  if (/^\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}/.test(s)) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return true;
  if (/^#?[0-9a-f]{6,32}$/i.test(s)) return true;
  if (/^v?\d+(\.\d+){1,3}(-[a-z0-9.]+)?$/i.test(s)) return true;
  // Numeric measurements, currency values, durations
  if (/^[+-]?[$₮€£¥]?\s*\d[\d,._]*\s*(%|ms|s|m|h|d|kb|mb|gb|tb|usd|mnt|req|tok|tokens|x)?$/i.test(s)) {
    return true;
  }
  // Model IDs like gemini-2.5-flash, gpt-4o-mini, claude-3-5-sonnet
  if (/^(gemini|gpt|o1|o3|claude|deepseek|llama|mistral|qwen|grok)-[a-z0-9._-]+$/i.test(s)) {
    return true;
  }
  // Code identifiers like camelCase/snake_case single token (no spaces)
  if (!/\s/.test(s) && (/[_]{1}/.test(s) || (/^[a-z]+[A-Z][a-zA-Z0-9]*$/.test(s) && s.length > 3))) {
    return true;
  }
  return false;
}

function lookupDirect(
  trimmed: string,
  locale: AppLocale,
  dynamicDict?: Record<string, string>
): string | null {
  if (dynamicDict) {
    if (dynamicDict[trimmed]) return dynamicDict[trimmed];
    const norm = normalizeLookupKey(trimmed);
    if (dynamicDict[norm]) return dynamicDict[norm];
  }

  const maps = LOCALE_MAPS[locale];
  if (maps) {
    const exactHit = maps.exact.get(trimmed);
    if (exactHit) return exactHit;
    const norm = normalizeLookupKey(trimmed);
    const normHit = maps.exact.get(norm);
    if (normHit) return normHit;
    const lowerHit = maps.lower.get(norm.toLowerCase());
    if (lowerHit) return lowerHit;
  }

  const patterns = LOCALE_PATTERNS[locale];
  if (patterns) {
    const norm = normalizeLookupKey(trimmed);
    for (const [regex, replacer] of patterns) {
      const m = norm.match(regex);
      if (m) {
        return replacer(...m);
      }
    }
  }

  return null;
}

const COMPOUND_SEPARATORS = [' · ', ' — ', ' – ', ' | ', ' / ', ': '];

function translateSegment(
  trimmed: string,
  locale: AppLocale,
  dynamicDict: Record<string, string> | undefined,
  depth: number
): { translated: string; matched: boolean } {
  if (!trimmed) return { translated: trimmed, matched: true };

  // Handle known default Mongolian strings when switching to English or other languages
  if (MN_DEFAULT_TO_EN[trimmed]) {
    if (locale === 'en') {
      return { translated: MN_DEFAULT_TO_EN[trimmed], matched: true };
    }
    if (locale !== 'mn') {
      return translateSegment(MN_DEFAULT_TO_EN[trimmed], locale, dynamicDict, depth + 1);
    }
    return { translated: trimmed, matched: true };
  }

  if (locale === 'en') {
    return { translated: trimmed, matched: true };
  }

  if (isAlreadyInTargetScript(trimmed, locale)) {
    return { translated: trimmed, matched: true };
  }

  // Always check direct lookup BEFORE non-translatable heuristics (so short words like "Go", "OK", "ID" still translate if in dictionary)
  const direct = lookupDirect(trimmed, locale, dynamicDict);
  if (direct !== null) {
    return { translated: direct, matched: true };
  }

  if (isNonTranslatableText(trimmed)) {
    return { translated: trimmed, matched: true };
  }

  if (depth >= 2) {
    return { translated: trimmed, matched: false };
  }

  // Handle trailing punctuation (e.g. "Email:" or "Loading..." or "Title *")
  const punctMatch = trimmed.match(/^(.+?)(\s*[:*!?…]+|\.{3})$/);
  if (punctMatch) {
    const [, core, suffix] = punctMatch;
    const coreRes = translateSegment(core.trim(), locale, dynamicDict, depth + 1);
    if (coreRes.matched && coreRes.translated !== core.trim()) {
      return { translated: `${coreRes.translated}${suffix}`, matched: true };
    }
  }

  // Handle parenthetical suffixes like "Label (optional)" or "Name (You)" or "Plan (Free)"
  const parenMatch = trimmed.match(/^(.+?)\s*\(([^()]+)\)$/);
  if (parenMatch) {
    const [, head, inside] = parenMatch;
    const headRes = translateSegment(head.trim(), locale, dynamicDict, depth + 1);
    const insideRes = translateSegment(inside.trim(), locale, dynamicDict, depth + 1);
    if (headRes.translated !== head.trim() || insideRes.translated !== inside.trim()) {
      return {
        translated: `${headRes.translated} (${insideRes.translated})`,
        matched: headRes.matched && insideRes.matched,
      };
    }
  }

  // Handle compound strings joined by common UI delimiters ("A · B", "A — B", "A: B")
  for (const sep of COMPOUND_SEPARATORS) {
    if (!trimmed.includes(sep)) continue;
    const parts = trimmed.split(sep);
    if (parts.length < 2 || parts.length > 5) continue;
    let anyChanged = false;
    let allMatched = true;
    const translatedParts = parts.map((part) => {
      const pTrim = part.trim();
      if (!pTrim) return part;
      const res = translateSegment(pTrim, locale, dynamicDict, depth + 1);
      if (res.translated !== pTrim) anyChanged = true;
      if (!res.matched) allMatched = false;
      return res.translated;
    });
    if (anyChanged) {
      return {
        translated: translatedParts.join(sep),
        matched: allMatched,
      };
    }
  }

  return { translated: trimmed, matched: false };
}

export function translateUiText(
  raw: string,
  locale: AppLocale,
  dynamicDict?: Record<string, string>
): { translated: string; matched: boolean } {
  if (!raw || !raw.trim()) {
    return { translated: raw, matched: true };
  }

  const leadingWs = raw.match(/^\s*/)?.[0] || '';
  const trailingWs = raw.match(/\s*$/)?.[0] || '';
  const trimmed = raw.slice(leadingWs.length, raw.length - trailingWs.length);

  const res = translateSegment(trimmed, locale, dynamicDict, 0);
  return {
    translated: `${leadingWs}${res.translated}${trailingWs}`,
    matched: res.matched,
  };
}
