import { WebsitePlatformSettings } from '../types/workflow';

function isSafeBrowserAssetUrl(raw: string | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^data:image\/(png|jpeg|jpg|webp|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  if (/^\/[A-Za-z0-9/_\-.]+$/.test(trimmed) && !trimmed.includes('..')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

function upsertMetaTag(attrName: 'name' | 'property', attrValue: string, content: string): void {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attrName}="${attrValue}"]`);
  if (!content) {
    if (el) el.remove();
    return;
  }
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attrName, attrValue);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

export function applySiteBrandingToDocument(website?: WebsitePlatformSettings): void {
  if (!website) return;

  const title = (website.siteTitle || website.platformName || 'A2U — Визуал Автоматжуулалтын Платформ').trim();
  document.title = title;

  if (website.showSeoMeta !== false) {
    const desc = (website.seoDescription || '').trim();
    const keywords = (website.seoKeywords || '').trim();
    const ogImg = isSafeBrowserAssetUrl(website.ogImageUrl) || isSafeBrowserAssetUrl(website.heroImageUrl);
    upsertMetaTag('name', 'description', desc);
    upsertMetaTag('name', 'keywords', keywords);
    upsertMetaTag('property', 'og:title', title);
    upsertMetaTag('property', 'og:description', desc);
    upsertMetaTag('property', 'og:image', ogImg);
    upsertMetaTag('name', 'twitter:title', title);
    upsertMetaTag('name', 'twitter:description', desc);
  } else {
    upsertMetaTag('name', 'description', '');
    upsertMetaTag('name', 'keywords', '');
    upsertMetaTag('property', 'og:image', '');
  }

  // Favicon update
  const existingFavicon = document.head.querySelector<HTMLLinkElement>('link[data-a2u-favicon="true"]');
  const safeFavicon = website.showFavicon !== false ? isSafeBrowserAssetUrl(website.faviconUrl) : '';
  if (safeFavicon) {
    const link = existingFavicon || document.createElement('link');
    link.setAttribute('rel', 'icon');
    link.setAttribute('data-a2u-favicon', 'true');
    link.setAttribute('href', safeFavicon);
    if (!existingFavicon) document.head.appendChild(link);
  } else if (existingFavicon) {
    existingFavicon.remove();
  }

  // Structured JSON-LD Schema.org metadata (textContent only, never innerHTML)
  const ldId = 'a2u-jsonld-schema';
  let ldScript = document.getElementById(ldId) as HTMLScriptElement | null;
  if (website.showSeoMeta !== false) {
    if (!ldScript) {
      ldScript = document.createElement('script');
      ldScript.id = ldId;
      ldScript.type = 'application/ld+json';
      document.head.appendChild(ldScript);
    }
    const schema: Record<string, unknown> = {
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: website.platformName || 'A2U',
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web',
      description: website.seoDescription || title,
    };
    if (website.showContactInfo !== false && (website.contactEmail || website.contactPhone)) {
      schema.provider = {
        '@type': 'Organization',
        name: website.platformName || 'A2U',
        ...(website.contactEmail ? { email: website.contactEmail } : {}),
        ...(website.contactPhone ? { telephone: website.contactPhone } : {}),
      };
    }
    ldScript.textContent = JSON.stringify(schema);
  } else if (ldScript) {
    ldScript.remove();
  }
}

export function resolveThemeLogoUrl(
  website: WebsitePlatformSettings | undefined,
  darkMode: boolean
): string {
  if (!website || website.showLogo === false) return '';
  const light = isSafeBrowserAssetUrl(website.logoLightUrl);
  const dark = isSafeBrowserAssetUrl(website.logoDarkUrl);
  const legacy = isSafeBrowserAssetUrl(website.logoUrl);
  if (darkMode) {
    return dark || legacy || light;
  }
  return light || legacy || dark;
}

export { isSafeBrowserAssetUrl };
