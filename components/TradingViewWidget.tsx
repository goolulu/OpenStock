'use client';

import { memo, useState, useEffect, type ReactNode } from 'react';
import useTradingViewWidget from "@/hooks/useTradingViewWidget";
import { cn } from "@/lib/utils";
import { Maximize2, Minimize2, PenLine, SquareArrowOutUpRight } from 'lucide-react';

enum WidgetExpansion {
    InPage = 'in-page',
    Fullscreen = 'fullscreen',
}

/** TradingView embed options, with optional OpenStock chart controls. */
interface TradingViewWidgetProps {
    scriptUrl: string;
    // A null config keeps the chart space visible while browser preferences are being read.
    config: Record<string, unknown> | null;
    // Height of the embed in pixels, excluding the optional chart header.
    height?: number;
    className?: string;
    allowExpand?: boolean;
    chartHeader?: {
        title: string;
        actionsLabel: string;
        // Menus must open inside the frame while it is the browser's fullscreen element.
        renderActions?: (portalContainer: HTMLDivElement | null) => ReactNode;
        workspace: { openLabel: string; closeLabel: string };
        fullChartLink: { href: string; label: string };
    };
    // Expand button text; translated pages pass the TradingViewWidget namespace, the marketing pages keep English
    labels?: { fullScreen: string; exitFullScreen: string; exitFullScreenHint: string };
}

const ENGLISH = { fullScreen: 'Full screen', exitFullScreen: 'Exit full screen', exitFullScreenHint: 'Exit full screen (Esc)' };

// Fullscreen resizes the same element in place: moving or re-creating the embed would reset the chart.
const TradingViewWidget = ({ scriptUrl, config, height = 600, className, allowExpand = false, chartHeader, labels = ENGLISH }: TradingViewWidgetProps) => {
    const [frame, setFrame] = useState<HTMLDivElement | null>(null);
    const [expansion, setExpansion] = useState<WidgetExpansion | null>(null);
    const [inlineHeight, setInlineHeight] = useState(0);
    const isExpanded = expansion !== null;
    const isExpandedInPage = expansion === WidgetExpansion.InPage;

    useEffect(() => {
        if (!frame) return;

        const onFullscreenChange = () => {
            if (document.fullscreenElement === frame) {
                setExpansion(WidgetExpansion.Fullscreen);
            } else {
                setExpansion((current) => current === WidgetExpansion.Fullscreen ? null : current);
            }
        };
        document.addEventListener('fullscreenchange', onFullscreenChange);
        return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
    }, [frame]);

    useEffect(() => {
        if (!isExpandedInPage) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !e.defaultPrevented) setExpansion(null);
        };
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        window.addEventListener('keydown', onKey);
        return () => {
            document.body.style.overflow = previousOverflow;
            window.removeEventListener('keydown', onKey);
        };
    }, [isExpandedInPage]);

    const containerRef = useTradingViewWidget(scriptUrl, config && { ...config, width: '100%', height: '100%', autosize: true });

    const toggleExpansion = async () => {
        const symbol = typeof config?.symbol === 'string' ? config.symbol : undefined;
        if (frame && document.fullscreenElement === frame) {
            try {
                await document.exitFullscreen();
            } catch (error) {
                console.warn('[TradingViewWidget] Could not exit browser fullscreen. Press Esc to return to the stock page.', { symbol, reason: error instanceof Error ? error.name : undefined });
            }
            return;
        }
        if (isExpanded) {
            setExpansion(null);
            return;
        }

        if (frame) {
            // Keep the stock page at the same scroll position while the chart leaves normal layout.
            setInlineHeight(frame.offsetHeight);
            // The browser can handle Escape even when a drawing tool has focus inside the iframe.
            if (document.fullscreenEnabled && frame.requestFullscreen) {
                try {
                    await frame.requestFullscreen();
                    return;
                } catch (error) {
                    console.warn('[TradingViewWidget] Could not enter browser fullscreen. Opening the drawing workspace in the page.', { symbol, reason: error instanceof Error ? error.name : undefined });
                }
            }
        }
        setExpansion(WidgetExpansion.InPage);
    };

    const workspaceLabel = isExpanded ? chartHeader?.workspace.closeLabel : chartHeader?.workspace.openLabel;

    const expandButton = allowExpand && (
        <button
            type="button"
            onClick={toggleExpansion}
            className={cn(
                'cursor-pointer focus-visible:outline-2',
                chartHeader ? cn('btn h-8 gap-1.5 px-2.5 text-[12px]', isExpanded ? 'btn-ghost' : 'btn-primary') : 'icon-btn',
                !chartHeader && 'absolute top-2 end-2 z-10 bg-card/80',
                !chartHeader && !isExpanded && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
            )}
            aria-label={workspaceLabel ?? (isExpanded ? labels.exitFullScreen : labels.fullScreen)}
            aria-expanded={chartHeader ? isExpanded : undefined}
            title={workspaceLabel ?? (isExpanded ? labels.exitFullScreenHint : labels.fullScreen)}
        >
            {isExpanded ? <Minimize2 aria-hidden /> : chartHeader ? <PenLine aria-hidden /> : <Maximize2 aria-hidden />}
            {workspaceLabel && <span>{workspaceLabel}</span>}
        </button>
    );

    return (
        <>
            {isExpanded && chartHeader && <div aria-hidden style={{ height: inlineHeight }} />}
            {isExpandedInPage && <div className="fixed inset-0 z-50 bg-page/70 backdrop-blur-[3px]" onClick={() => setExpansion(null)} />}
            <div
                ref={chartHeader ? setFrame : undefined}
                className={cn(
                    'tv-frame group flex flex-col',
                    isExpandedInPage && 'fixed inset-3 z-50 shadow-[0_0_0_4px_var(--frame),0_24px_60px_oklch(0_0_0/0.6)]',
                    isExpandedInPage && chartHeader && 'max-sm:inset-0',
                    isExpanded && chartHeader && 'max-sm:rounded-none max-sm:pt-[env(safe-area-inset-top)] max-sm:pb-[env(safe-area-inset-bottom)]',
                    expansion === WidgetExpansion.Fullscreen && 'rounded-none',
                )}
            >
                {chartHeader ? (
                    <div className="flex min-w-0 shrink-0 items-center justify-between gap-2 border-b border-line bg-card py-1 ps-3 pe-1.5">
                        <h2 className="section-title min-w-0 truncate">{chartHeader.title}</h2>
                        <div role="group" aria-label={chartHeader.actionsLabel} className="flex shrink-0 items-center gap-1">
                            {chartHeader.renderActions?.(expansion === WidgetExpansion.Fullscreen ? frame : null)}
                            <a
                                href={chartHeader.fullChartLink.href}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={chartHeader.fullChartLink.label}
                                title={chartHeader.fullChartLink.label}
                                className="icon-btn focus-visible:outline-2"
                            >
                                <SquareArrowOutUpRight aria-hidden />
                            </a>
                            {expandButton}
                        </div>
                    </div>
                ) : expandButton}
                {/* Size the iframe's parent. On phones give the drawing rail most of the visible screen
                    without compressing it on short screens or resizing the other widget types. */}
                <div
                    className={cn('min-h-0 min-w-0', isExpanded ? 'flex-1' : chartHeader && 'max-sm:min-h-[calc(100svh_-_7rem)]')}
                    style={isExpanded ? undefined : { height }}
                >
                    <div
                        ref={containerRef}
                        className={cn('tradingview-widget-container', className)}
                        style={{ height: '100%', width: '100%' }}
                    />
                </div>
            </div>
        </>
    );
}

export default memo(TradingViewWidget);
