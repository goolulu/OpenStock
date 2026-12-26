// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { NextIntlClientProvider } from 'next-intl';
import Sidebar from '@/components/shell/Sidebar';
import en from '@/messages/en.json';

vi.mock('next/navigation', () => ({
    usePathname: () => '/portfolio',
    useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/components/SearchCommand', () => ({ openSearch: vi.fn() }));
vi.mock('@/lib/actions/auth.actions', () => ({ signOut: vi.fn() }));
vi.mock('@/lib/actions/locale.actions', () => ({ setLocale: vi.fn() }));

it('keeps the sidebar focused on investing while retaining language and account controls', () => {
    const { container } = render(<NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
        <Sidebar user={{ name:'Test User', email:'test@example.com' } as User} watchlist={[{ symbol:'AMAT', company:'Applied Materials' }]} />
    </NextIntlClientProvider>);
    for (const href of ['/help', '/api-docs', '/about', '/terms']) {
        expect(container.querySelector(`a[href="${href}"]`)).toBeNull();
    }
    expect(screen.queryByRole('button', { name: en.Sidebar.support })).toBeNull();
    expect(container.querySelector('a[href="/sponsor#tiers"]')).toBeNull();
    expect(screen.queryByText(en.Sidebar.sponsorPitch)).toBeNull();
    expect(screen.queryByText('Orbit')).toBeNull();
    expect(screen.queryByAltText('ProxySeller')).toBeNull();
    expect(screen.queryAllByText(en.Sidebar.sponsor)).toHaveLength(0);
    for (const label of [en.Sidebar.overview, en.Sidebar.portfolio, en.Sidebar.decision]) {
        expect(screen.getByRole('link', { name:label })).toBeTruthy();
    }
    expect(screen.getByRole('link', { name:/Watchlist/ })).toBeTruthy();
    expect(screen.getByRole('link', { name:/AMAT/ })).toBeTruthy();
    expect(screen.getByRole('button', { name:/Language/ })).toBeTruthy();
    expect(screen.getByRole('button', { name:en.Sidebar.signOut })).toBeTruthy();
});
