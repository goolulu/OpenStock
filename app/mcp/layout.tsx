import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale } from 'next-intl/server';
import HtmlLang from '@/components/HtmlLang';

export const metadata: Metadata = { referrer: 'no-referrer', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

export default async function McpAuthLayout({ children }: { children: ReactNode }) {
    const locale = await getLocale();
    return (
        <NextIntlClientProvider>
            <HtmlLang locale={locale} />
            <main className="grid min-h-screen place-items-center px-4 py-8">
                <section className="card w-full max-w-lg p-6 sm:p-8">{children}</section>
            </main>
        </NextIntlClientProvider>
    );
}
