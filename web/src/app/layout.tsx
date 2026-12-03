import type { Metadata } from 'next';
import { getSiteConfig } from '@/lib/data-loader';
import { ogImageUrl } from '@/lib/format';

const siteConfig = getSiteConfig();
const defaultTitle = `${siteConfig.site_name} — ${siteConfig.tagline}`;

export const metadata: Metadata = {
  metadataBase: new URL(siteConfig.site_url),
  title: {
    default: defaultTitle,
    template: `%s | ${siteConfig.site_name}`,
  },
  description: siteConfig.tagline,
  openGraph: {
    type: 'website',
    siteName: siteConfig.site_name,
    locale: 'en_US',
    url: `${siteConfig.site_url}/en/`,
    title: defaultTitle,
    description: siteConfig.tagline,
    images: [
      {
        url: ogImageUrl(siteConfig.site_url),
        width: 1200,
        height: 630,
        alt: siteConfig.site_name,
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: defaultTitle,
    description: siteConfig.tagline,
    images: [ogImageUrl(siteConfig.site_url)],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const ga4Id = (
    process.env.NEXT_PUBLIC_GA4_ID ||
    siteConfig.monetization.ga4_measurement_id ||
    ''
  ).trim();

  const ga4LoaderScript = ga4Id
    ? `(function(){if(['kbu3986.github.io','pin2pin.dev','www.pin2pin.dev'].indexOf(window.location.hostname.toLowerCase().replace(/\\.$/,''))!==-1){window.dataLayer=window.dataLayer||[];function gtag(){window.dataLayer.push(arguments);}window.gtag=gtag;var s=document.createElement('script');s.async=true;s.src=${JSON.stringify(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ga4Id)}`)};document.head.appendChild(s);gtag('js',new Date());gtag('config',${JSON.stringify(ga4Id).replace(/</g, '\\u003c')},{anonymize_ip:true});}})();`
    : '';

  const rawBasePath = (process.env.NEXT_PUBLIC_BASE_PATH || '').trim().replace(/\/+$/, '');
  const basePath =
    rawBasePath && rawBasePath !== '/'
      ? rawBasePath.startsWith('/')
        ? rawBasePath
        : `/${rawBasePath}`
      : '';

  return (
    <html
      lang="en"
      data-type="software"
      data-radius="sharp"
      data-ground="sage"
      data-buttons="pill"
      data-motion=""
      suppressHydrationWarning
    >
      <head>
        <meta name="theme-color" content="#0f0f0f" />
        <meta name="site-kind" content="software" />
        <meta name="page-type" content="software" />
        <link rel="icon" href={`${basePath}/favicon.ico`} sizes="32x32 48x48" />
        <link rel="icon" href={`${basePath}/favicon.svg`} type="image/svg+xml" />
        <link rel="apple-touch-icon" href={`${basePath}/apple-touch-icon.png`} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Epilogue:wght@400..700&family=JetBrains+Mono:wght@400..500&display=swap"
          rel="stylesheet"
        />
        {/* AdSense Auto Ads is intentionally NOT loaded here: it lives in app/en/layout.tsx so that
            404.html and the root redirect index.html (thin / no-content pages) never serve ads. */}
        {ga4LoaderScript && (
          <script
            dangerouslySetInnerHTML={{
              __html: ga4LoaderScript,
            }}
          />
        )}
      </head>
      <body>{children}</body>
    </html>
  );
}
