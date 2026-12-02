import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Bell, KeyRound, ShieldCheck, Star } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import Panel from "@/components/Panel";
import ProfileForm from "@/components/profile/ProfileForm";
import PasswordForm from "@/components/profile/PasswordForm";
import McpTokenPanel from "@/components/profile/McpTokenPanel";
import McpOAuthSetup from "@/components/profile/McpOAuthSetup";
import { getMcpTokens } from "@/lib/actions/mcp-tokens.actions";
import { auth, getSession } from "@/lib/better-auth/auth";
import { getUserWatchlist } from "@/lib/actions/watchlist.actions";
import { getUserAlerts } from "@/lib/actions/alert.actions";
import { alertsEnabled } from "@/lib/market-data";
import { getMcpOAuthConfig, McpOAuthStatus } from "@/lib/mcp/oauth-config";

export async function generateMetadata() {
    const t = await getTranslations('ProfilePage');
    return { title: `${t('metaTitle')} | OpenStock` };
}

export default async function ProfilePage() {
    const session = await getSession();
    if (!session?.user) redirect('/sign-in');
    const { user } = session;
    const t = await getTranslations('ProfilePage');
    const tMcp = await getTranslations('McpTokens');
    const locale = await getLocale();
    const oauth = getMcpOAuthConfig();
    const setupTitle = oauth.status === McpOAuthStatus.Enabled && user.id === oauth.setupUserId
        ? (await getTranslations('McpOAuthSetup'))('title')
        : null;

    const methodLabels: Record<string, string> = {
        credential: t('methodCredential'),
        google: 'Google',
        github: 'GitHub',
    };

    const [accounts, watchlist, alerts, mcpTokens] = await Promise.all([
        auth.api.listUserAccounts({ headers: await headers() }).catch(() => []),
        getUserWatchlist(),
        getUserAlerts(),
        getMcpTokens().catch(() => null),
    ]);
    const linked = new Set(accounts.map((a: { providerId: string }) => a.providerId));
    const activeAlerts = alerts.filter((a: { triggered?: boolean }) => !a.triggered).length;
    const memberSince = new Date(user.createdAt).toLocaleDateString(locale, { month: 'long', year: 'numeric' });

    const stats = [
        { label: t('statWatching'), value: watchlist.length, icon: Star },
        { label: alertsEnabled ? t('statActiveAlerts') : t('statPausedAlerts'), value: activeAlerts, icon: Bell },
        { label: t('statSignInMethods'), value: linked.size, icon: ShieldCheck },
    ];

    return (
        <>
            <section className="hatch">
                <div className="card flex flex-wrap items-center gap-4 p-5">
                    <span className="grid size-14 flex-none place-items-center rounded-full bg-brand-soft text-[22px] font-bold text-brand-ink">
                        {user.name?.[0]?.toUpperCase() ?? '?'}
                    </span>
                    <div className="min-w-0 flex-1">
                        <h1 dir="auto" className="truncate text-[22px] font-bold tracking-[-0.03em] rtl:text-right">{user.name}</h1>
                        <p className="truncate text-faint">{user.email} · {t('memberSince', { date: memberSince })}</p>
                    </div>
                </div>
                <div className="bento mt-[3px]">
                    {stats.map(({ label, value, icon: Icon }) => (
                        <div key={label} className="bento-tile col-span-4 gap-2.5 max-lg:col-span-12">
                            <div className="bento-head"><span className="bento-ico"><Icon /></span>{label}</div>
                            <p className="bento-value text-[26px]">{value}</p>
                        </div>
                    ))}
                </div>
            </section>

            <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(320px,420px)]">
                <Panel title={t('detailsTitle')} sub={t('detailsSub')}>
                    <ProfileForm
                        initial={{
                            name: user.name,
                            country: user.country ?? 'US',
                            investmentGoals: user.investmentGoals ?? 'Growth',
                            riskTolerance: user.riskTolerance ?? 'Medium',
                            preferredIndustry: user.preferredIndustry ?? 'Technology',
                        }}
                    />
                </Panel>

                <div className="flex min-w-0 flex-col gap-3">
                    <Panel title={t('signInMethodsTitle')} sub={t('signInMethodsSub')}>
                        <ul className="row-list">
                            {[...linked].map((id) => (
                                <li key={id} className="flex items-center gap-3 px-3.5 py-3">
                                    <span className="bento-ico"><KeyRound /></span>
                                    <span className="flex-1 font-semibold">{methodLabels[id] ?? id}</span>
                                    <span className="pill is-up">{t('connected')}</span>
                                </li>
                            ))}
                        </ul>
                    </Panel>

                    {linked.has('credential') && (
                        <Panel title={t('passwordTitle')} sub={t('passwordSub')}>
                            <PasswordForm />
                        </Panel>
                    )}
                    <Panel title={tMcp('title')} sub={tMcp('description')}>
                        <McpTokenPanel initialTokens={mcpTokens} />
                    </Panel>
                    {setupTitle && <Panel title={setupTitle}><McpOAuthSetup /></Panel>}
                </div>
            </div>
        </>
    );
}
