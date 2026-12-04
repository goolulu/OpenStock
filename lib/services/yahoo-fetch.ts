import { ProxyAgent } from 'undici';

const yahooHost = 'query1.finance.yahoo.com';
let configuredAgent: { url: string; agent: ProxyAgent } | undefined;

type YahooFetchOptions = RequestInit & {
    next?: { revalidate?: number };
    dispatcher?: ProxyAgent;
};

export function fetchYahooFinance(url: string, options: Omit<YahooFetchOptions,'dispatcher'> = {}) {
    const target = new URL(url);
    if (target.protocol !== 'https:' || target.hostname !== yahooHost || target.port || target.username || target.password) {
        throw new Error('Invalid Yahoo Finance origin');
    }

    const proxy = process.env.YAHOO_FINANCE_PROXY_URL?.trim();
    if (!proxy) return fetch(url, options);
    if (configuredAgent?.url !== proxy) {
        const endpoint = new URL(proxy);
        if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.pathname !== '/' || endpoint.search || endpoint.hash) {
            throw new Error('Invalid Yahoo Finance proxy URL');
        }
        const previous = configuredAgent;
        configuredAgent = { url:proxy, agent:new ProxyAgent(endpoint.toString()) };
        if (previous) void previous.agent.close().catch(() => {});
    }
    // The dispatcher is request-local: no global HTTP(S)_PROXY or dispatcher.
    // Prevent redirects from taking this dispatcher to a different host.
    const init: YahooFetchOptions = { ...options, redirect:'error', dispatcher:configuredAgent.agent };
    return fetch(url, init);
}
