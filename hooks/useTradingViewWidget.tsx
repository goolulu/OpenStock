'use client';
import { useEffect, useRef } from "react";

// Mounts a TradingView embed once per script + config. Size changes (e.g. fullscreen) must not
// re-run this: re-creating the embed wipes indicators the user added.
const useTradingViewWidget = (scriptUrl: string, config: Record<string, unknown> | null) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const serializedConfig = config === null ? null : JSON.stringify(config);
    const symbol = typeof config?.symbol === 'string' ? config.symbol : undefined;

    useEffect(() => {
        const container = containerRef.current;
        if (!container || serializedConfig === null) return;

        container.innerHTML = '<div class="tradingview-widget-container__widget" style="width: 100%; height: 100%;"></div>';

        const script = document.createElement("script");
        script.src = scriptUrl;
        script.async = true;
        script.innerHTML = serializedConfig;
        const onScriptError = () => {
            const widget = new URL(script.src).pathname.split('/').pop();
            console.warn('[TradingViewWidget] Embed script failed to load. Check network access or content blockers.', { widget, symbol });
        };
        script.addEventListener('error', onScriptError, { once: true });
        container.appendChild(script);

        return () => {
            script.removeEventListener('error', onScriptError);
            container.innerHTML = '';
        }
    }, [scriptUrl, serializedConfig, symbol])

    return containerRef;
}
export default useTradingViewWidget
