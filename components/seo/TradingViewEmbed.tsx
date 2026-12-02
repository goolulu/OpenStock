import TradingViewWidget from '@/components/TradingViewWidget';
import type { ComponentProps } from 'react';

// The widget frame clips overflow, so the attribution TradingView requires sits under it,
// visible, with their link left as nofollow the way their embed snippet ships it.
export default function TradingViewEmbed({
    scriptUrl,
    config,
    height,
    chartHeader,
    creditHref,
    creditLabel,
}: {
    scriptUrl: string;
    config: Record<string, unknown>;
    height: number;
    chartHeader?: ComponentProps<typeof TradingViewWidget>['chartHeader'];
    creditHref: string;
    creditLabel: string;
}) {
    return (
        <div>
            <TradingViewWidget scriptUrl={scriptUrl} config={config} height={height} allowExpand chartHeader={chartHeader} />
            <p className="tradingview-widget-copyright">
                <a href={creditHref} target="_blank" rel="noopener nofollow">{creditLabel}</a>
            </p>
        </div>
    );
}
