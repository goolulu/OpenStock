'use client';

import { useEffect, useState } from 'react';
import {
    ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight, Brush, ChartBarBig, ChevronRight, Circle, Crosshair, Dot, Eraser, Eye, EyeOff, Flag,
    Globe, Grid2X2, Heart, Highlighter, ImageIcon, Lock, LockOpen, Magnet, Minus, MousePointer2, MoveUpRight, Pencil, Ruler, Scan, SeparatorVertical,
    Network, Pin, SlidersHorizontal, Spline, Square, Star, Trash2, Triangle, Type, ZoomIn, type LucideIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { DrawingTool as D } from './chart-drawing-primitive';
import type { ExtendedTool } from './chart-drawing-tools';

export type Cursor = D.Cursor | 'dot' | 'arrowCursor' | 'demo' | 'magic';
export type Tool = D | ExtendedTool | Cursor | 'eraser' | 'zoom' | 'anchoredProfile' | 'barsPattern';
export type MagnetMode = 'off' | 'weak' | 'strong';
export const isCursor = (tool: Tool): tool is Cursor => [D.Cursor,'dot','arrowCursor','demo','magic'].includes(tool);

type Entry = [Tool, string, LucideIcon?];
type Section = [string, Entry[]];
const groups: { key: string; label: string; icon: LucideIcon; sections: Section[] }[] = [
    {key:'cursors',label:'Cursors',icon:Crosshair,sections:[['',[
        [D.Cursor,'Cross',Crosshair],['dot','Dot',Dot],['arrowCursor','Arrow cursor',MousePointer2],
        ['demo','Demonstration',Circle],['magic','Magic',Heart],['eraser','Eraser',Eraser],
    ]]]},
    {key:'trend',label:'Trend tools',icon:Spline,sections:[['Lines',[
        [D.TrendLine,'Trend line',Spline],[D.Ray,'Ray',ArrowUpRight],['infoLine','Info line',Spline],
        ['extendedLine','Extended line',Spline],['trendAngle','Trend angle',MoveUpRight],[D.HorizontalLine,'Horizontal line',Minus],
        ['horizontalRay','Horizontal ray',Minus],[D.VerticalLine,'Vertical line',SeparatorVertical],['crossLine','Cross line',Crosshair],
    ]],['Channels',[
        ['parallelChannel','Parallel channel'],['regression','Regression trend'],['flatChannel','Flat top/bottom'],['disjointChannel','Disjoint channel'],
    ]],['Pitchforks',[
        ['pitchfork','Pitchfork'],['schiffPitchfork','Schiff pitchfork'],['modifiedSchiff','Modified Schiff pitchfork'],['insidePitchfork','Inside pitchfork'],
    ]]]},
    {key:'fib',label:'Gann and Fibonacci tools',icon:ChartBarBig,sections:[['Fibonacci',[
        [D.Fibonacci,'Fib retracement'],['fibExtension','Trend-based Fib extension'],['fibChannel','Fib channel'],
        ['fibTime','Fib time zone'],['fibFan','Fib speed resistance fan'],['trendFibTime','Trend-based Fib time'],
        ['fibCircles','Fib circles',Circle],['fibSpiral','Fib spiral'],['fibArcs','Fib speed resistance arcs'],['fibWedge','Fib wedge'],['pitchfan','Pitchfan'],
    ]],['Gann', [['gannBox','Gann box',Grid2X2],['gannSquareFixed','Gann square fixed',Grid2X2],['gannSquare','Gann square',Grid2X2],['gannFan','Gann fan']]]]},
    {key:'patterns',label:'Patterns',icon:Network,sections:[['Patterns',[
        ['xabcd','XABCD pattern'],['cypher','Cypher pattern'],['headShoulders','Head and shoulders'],
        ['abcd','ABCD pattern'],['trianglePattern','Triangle pattern',Triangle],['threeDrives','Three drives pattern'],
    ]],['Elliott waves',[
        ['elliottImpulse','Elliott impulse wave (12345)'],['elliottCorrection','Elliott correction wave (ABC)'],
        ['elliottTriangle','Elliott triangle wave (ABCDE)'],['elliottDouble','Elliott double combo (WXY)'],
        ['elliottTriple','Elliott triple combo (WXYXZ)'],
    ]],['Cycles', [['cyclicLines','Cyclic lines'],['timeCycles','Time cycles'],['sineLine','Sine line']]]]},
    {key:'forecast',label:'Forecasting and measurement tools',icon:SlidersHorizontal,sections:[['Projection',[
        ['longPosition','Long position',SlidersHorizontal],['shortPosition','Short position',SlidersHorizontal],['forecastLine','Forecast'],['barsPattern','Bars pattern'],['ghostFeed','Ghost feed'],['sector','Sector'],
    ]],['Volume-based',[
        ['anchoredVwap','Anchored VWAP'],[D.VolumeProfile,'Fixed range volume profile',ChartBarBig],['anchoredProfile','Anchored volume profile',ChartBarBig],
    ]],['Measurer',[
        ['priceRange','Price range',Ruler],['dateRange','Date range',Ruler],['datePriceRange','Date and price range',Ruler],
    ]]]},
    {key:'geometry',label:'Geometric shapes',icon:Brush,sections:[['Brushes',[
        [D.Brush,'Brush',Brush],[D.Highlighter,'Highlighter',Highlighter],
    ]],['Arrows',[
        ['arrow','Arrow',ArrowUpRight],['arrowMarker','Arrow marker',ArrowUpRight],['arrowUp','Arrow mark up',ArrowUp],['arrowDown','Arrow mark down',ArrowDown],
        ['arrowLeft','Arrow mark left',ArrowLeft],['arrowRight','Arrow mark right',ArrowRight],
    ]],['Shapes',[
        [D.PriceZone,'Rectangle',Square],['rotatedRectangle','Rotated rectangle',Square],['path','Path',Spline],['circle','Circle',Circle],
        ['ellipse','Ellipse',Circle],['polyline','Polyline',Spline],['triangle','Triangle',Triangle],['arc','Arc',Spline],['curve','Curve',Spline],['doubleCurve','Double curve',Spline],
    ]]]},
    {key:'annotation',label:'Annotation tools',icon:Type,sections:[['Text and notes',[
        ['text','Text',Type],['anchoredText','Anchored text',Type],[D.Note,'Note'],['anchoredNote','Anchored note',Pin],['priceNote','Price note'],['pin','Pin'],
        ['table','Table',Grid2X2],['callout','Callout'],['comment','Comment'],['priceLabel','Price label'],['signpost','Signpost'],['flagMark','Flag mark',Flag],
    ]],['Media', [['image','Image',ImageIcon]]]]},
];
const stickers = [
    ['Symbols',['★','♥','✓','✕','⚠️','❓','❗','💡','🎯','🔥','⚡','🚀']],
    ['Market',['⬆️','⬇️','📈','📉','🟢','🔴','🐂','🐻','💰','🛑','🏁','💎']],
    ['Emoji',['😀','🙂','😎','😮','😬','😰','🤔','💪','👏','👍','👎','🙌']],
] as const;
const shortcuts: Partial<Record<Tool,string>> = { [D.TrendLine]:'Alt+T', [D.HorizontalLine]:'Alt+H', [D.VerticalLine]:'Alt+V' };
export const toolName = (tool: Tool) => groups.flatMap(g => g.sections.flatMap(s => s[1])).find(e => e[0] === tool)?.[1] ?? (
    tool === 'zoom' ? 'Zoom in' : tool === D.Measure ? 'Measure' : 'Icons'
);

const favoriteCatalog = new Map<Tool, { title: string; Icon: LucideIcon }>();
for (const group of groups.filter(group => group.key !== 'cursors')) {
    for (const [,entries] of group.sections) {
        for (const [id,title,Icon = group.icon] of entries) favoriteCatalog.set(id,{title,Icon});
    }
}
const favoritesKey = 'openstock:chart-drawing-favorites';
type Favorites = { ids: Tool[]; visible: boolean };
const emptyFavorites: Favorites = {ids:[],visible:true};
function readFavorites(raw: string | null): Favorites {
    try {
        const value = JSON.parse(raw ?? 'null');
        if (!Array.isArray(value?.ids)) return emptyFavorites;
        const ids = [...new Set<Tool>(value.ids.filter((id: Tool) => favoriteCatalog.has(id)))];
        return {ids,visible:value.visible !== false};
    } catch { return emptyFavorites; }
}

export function useDrawingFavorites() {
    const [favorites,setFavorites] = useState(emptyFavorites);
    useEffect(() => {
        try { setFavorites(readFavorites(localStorage.getItem(favoritesKey))); } catch { /* storage optional */ }
        const sync = (event: StorageEvent) => {
            if (event.key === favoritesKey || event.key === null) setFavorites(readFavorites(event.newValue));
        };
        window.addEventListener('storage',sync);
        return () => window.removeEventListener('storage',sync);
    },[]);
    const update = (next: Favorites) => {
        setFavorites(next);
        try { localStorage.setItem(favoritesKey,JSON.stringify(next)); } catch { /* storage optional */ }
    };
    const toggle = (id: Tool) => {
        const exists = favorites.ids.includes(id);
        update({ids:exists ? favorites.ids.filter(value => value !== id) : [...favorites.ids,id],
            visible:exists ? favorites.visible : true});
    };
    return { favorites, toggle, toggleVisible:() => update({...favorites,visible:!favorites.visible}) };
}

const allowedTool = (tool: Tool, locked: boolean, canVolume: boolean) => (!locked || isCursor(tool) || tool === 'zoom')
    && (canVolume || ![D.VolumeProfile,'anchoredProfile','anchoredVwap'].includes(tool));

export function DrawingFavoritesBar({ favorites, tool, onTool, locked, canVolume }: Pick<Props,'favorites'|'tool'|'onTool'|'locked'|'canVolume'>) {
    if (!favorites.visible || !favorites.ids.length) return null;
    return <div role="group" aria-label="Favorite drawing tools"
        className="mx-2 my-1 flex w-fit max-w-[calc(100%-16px)] shrink-0 items-center gap-0.5 overflow-x-auto rounded-md border border-[#383a44] bg-[#20232b] p-0.5 [scrollbar-width:thin]">
        {favorites.ids.map(id => {
            const entry = favoriteCatalog.get(id);
            if (!entry) return null;
            const {Icon,title} = entry;
            return <button key={id} type="button" title={title} aria-pressed={tool === id} disabled={!allowedTool(id,locked,canVolume)}
                onClick={() => onTool(id)}
                className="flex min-h-8 shrink-0 items-center gap-1.5 rounded px-2 text-xs text-[#ced2dd] hover:bg-[#343947] hover:text-white aria-pressed:bg-[#303847] aria-pressed:text-[#8ba8ff] disabled:opacity-35">
                <Icon aria-hidden className="size-4 stroke-[1.55]" />{title}
            </button>;
        })}
    </div>;
}

type Props = {
    tool: Tool;
    favorites: Favorites;
    onFavorite: (tool: Tool) => void;
    onToggleFavorites: () => void;
    onTool: (tool: Tool) => void;
    sticker: string;
    onSticker: (value: string) => void;
    locked: boolean;
    onLock: () => void;
    hidden: boolean;
    onHide: () => void;
    hasDrawings: boolean;
    hasIndicators: boolean;
    indicatorsHidden: boolean;
    onHideIndicators?: () => void;
    onRemoveIndicators?: () => void;
    onClear: () => void;
    sync: boolean;
    onSync?: () => void;
    magnet: MagnetMode;
    onMagnet: (mode: MagnetMode) => void;
    snapIndicators: boolean;
    onSnapIndicators: (value: boolean) => void;
    stay: boolean;
    onStay: () => void;
    canVolume: boolean;
    onFit: () => void;
    container?: HTMLElement | null;
};

const buttonClass = 'grid size-8 shrink-0 place-items-center rounded-md text-[#aeb2bc] hover:bg-[#30343d] hover:text-white focus-visible:outline-2 focus-visible:outline-[#6a91ff] disabled:opacity-35 aria-pressed:bg-[#303847] aria-pressed:text-[#8ba8ff] [&>svg]:size-[19px] [&>svg]:stroke-[1.55] sm:size-[35px]';
// Reserve the same arrow column whether or not a row opens a menu.
const toolRowClass = 'grid shrink-0 grid-cols-[32px_12px] items-center sm:grid-cols-[35px_12px]';
const divider = <span aria-hidden className="mx-0.5 h-6 w-px shrink-0 bg-[#393c45] sm:mx-auto sm:my-[3px] sm:h-px sm:w-6" />;

function DrawingMenu({ label, children, container }: {
    label: string;
    children: React.ReactNode;
    container?: HTMLElement | null;
}) {
    const [open, setOpen] = useState(false);
    return (
        <DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
            <DropdownMenuTrigger
                className="grid h-full w-3 place-items-center rounded-sm text-[#777d8c] hover:bg-[#343947] hover:text-white focus-visible:outline-2 focus-visible:outline-[#6a91ff] data-[state=open]:bg-[#343947]"
                aria-label={label} title={label}
            >
                <ChevronRight aria-hidden className="size-[11px] max-sm:rotate-90" />
            </DropdownMenuTrigger>
            {/* Unmount the popup and its positioning wrapper immediately. The wrapper
                itself can intercept a chart click during the normal exit animation. */}
            {open && <DropdownMenuContent
                side="right" align="start" container={container}
                className="max-w-[calc(100vw-64px)] min-w-[216px] border-[#383b43] bg-[#20232b] p-1.5 text-[#ecedf0] shadow-xl [&_[data-highlighted]]:bg-[#343947] [&_[data-highlighted]]:text-[#f4f5f7]"
            >{children}</DropdownMenuContent>}
        </DropdownMenu>
    );
}

export default function ChartDrawingToolbar(p: Props) {
    const t = useTranslations('StockChart.tools');
    const inherited = useTranslations('StockChart.toolbar');
    const locale = useLocale();
    const [last, setLast] = useState<Record<string,Tool>>({});
    const [stickerTab, setStickerTab] = useState(0);
    const allowed = (tool: Tool) => allowedTool(tool,p.locked,p.canVolume);
    const active = (tool: Tool) => p.tool === tool;
    const menu = (label: string, content: React.ReactNode) => (
        <DrawingMenu label={label} container={p.container}>{content}</DrawingMenu>
    );
    const btn = (name: string, Icon: LucideIcon, onClick: () => void, pressed?: boolean, disabled?: boolean) => (
        <button type="button" className={buttonClass} aria-label={name} title={name} aria-pressed={pressed} disabled={disabled} onClick={onClick}><Icon aria-hidden /></button>
    );
    const choose = (key:string, tool:Tool) => { setLast(prev => ({...prev,[key]:tool})); p.onTool(tool); };
    const groupName = (key: string, label: string) => key === 'trend' ? inherited('trend') : label;
    return (
        <div role="group" aria-label={t('label')} data-native-drawing-toolbar dir={locale.startsWith('ar') ? 'ltr' : undefined}
            className="flex shrink-0 items-center gap-[2px] overflow-auto border-b border-[#383a44] bg-[#181a20] px-0.5 py-[3px] [scrollbar-width:thin] sm:w-[53px] sm:flex-col sm:items-center sm:gap-0 sm:border-r sm:border-b-0">
            {groups.map(({key,label,icon,sections}) => {
                const entries = sections.flatMap(s => s[1]);
                const picked = entries.find(e => e[0] === last[key]) ?? entries[0];
                const [id, name, Icon = icon] = picked;
                return <div key={key} className={toolRowClass}>
                    {btn(name,Icon,() => p.onTool(id),active(id),!allowed(id))}
                    {menu(groupName(key,label),sections.map(([heading,items],i) => <div role="group" aria-label={heading || label} key={heading}>
                        {!!i && <DropdownMenuSeparator />}
                        {heading && <DropdownMenuLabel className="px-2 pt-1.5 text-[10px] font-medium tracking-[.13em] text-[#a5a9b5] uppercase">{heading}</DropdownMenuLabel>}
                        {items.map(([value,title,ItemIcon = icon]) => {
                            const favorited = p.favorites.ids.includes(value);
                            return <div role="presentation" className="flex items-center" key={value}>
                                <DropdownMenuItem aria-label={title} disabled={!allowed(value)}
                                    className={'min-w-0 flex-1 ' + (active(value) ? 'bg-[#303847] text-[#8ba8ff]' : '')} onSelect={() => choose(key,value)}>
                                    <ItemIcon aria-hidden className="size-[17px] stroke-[1.55]" />{title}
                                    {shortcuts[value] && <kbd className="ml-auto pl-2 text-[10px] text-[#c2c7d3]">{shortcuts[value]}</kbd>}
                                </DropdownMenuItem>
                                {favoriteCatalog.has(value) && <DropdownMenuItem role="menuitemcheckbox" aria-checked={favorited}
                                    aria-label={'Favorite '+title} title={(favorited ? 'Remove from favorites: ' : 'Add to favorites: ')+title}
                                    className={'ml-1 grid size-8 shrink-0 place-items-center p-0 ' + (favorited ? 'text-[#f2c766]' : 'text-[#aeb2bc]')}
                                    onSelect={event => { event.preventDefault(); p.onFavorite(value); }}>
                                    <Star aria-hidden className={'size-4 text-current ' + (favorited ? 'fill-current' : '')} />
                                </DropdownMenuItem>}
                            </div>;
                        })}
                    </div>))}
                </div>;
            })}
            <div className={toolRowClass}>
                {btn('Icons',Heart,() => p.onTool('sticker'),active('sticker'),p.locked)}
                {menu('Choose icon',<>
                    <DropdownMenuLabel>Icons</DropdownMenuLabel>
                    <div role="group" aria-label={stickers[stickerTab][0]} className="grid grid-cols-4">
                        {stickers[stickerTab][1].map(value => <DropdownMenuItem key={value} aria-label={'Place '+value}
                            onSelect={() => p.onSticker(value)} disabled={p.locked} className="justify-center text-lg">{value}</DropdownMenuItem>)}
                    </div>
                    <DropdownMenuSeparator />
                    <div className="flex justify-between">{stickers.map(([label],i) => <DropdownMenuItem key={label}
                        className={i === stickerTab ? 'bg-[#303847]' : undefined} onSelect={event => { event.preventDefault(); setStickerTab(i); }}>{label}</DropdownMenuItem>)}</div>
                </>)}
            </div>
            {!!p.favorites.ids.length && <div className={toolRowClass}>
                {btn('Show favorite drawing tools',Star,p.onToggleFavorites,p.favorites.visible)}
            </div>}
            {divider}
            <div className={toolRowClass}>{btn(t('measure'),Ruler,() => p.onTool(D.Measure),active(D.Measure),p.locked)}</div>
            <div className={toolRowClass}>
                {btn('Zoom in',ZoomIn,() => p.onTool('zoom'),active('zoom'))}
                {menu('Zoom options', <DropdownMenuItem onSelect={p.onFit}><Scan aria-hidden />{t('fit')}</DropdownMenuItem>)}
            </div>
            {divider}
            <div className={toolRowClass}>
                {btn(t('snap'),Magnet,() => p.onMagnet(p.magnet === 'off' ? 'weak' : 'off'),p.magnet !== 'off')}
                {menu('Magnet options',<>
                    {(['off','weak','strong'] as const).map(mode => <DropdownMenuCheckboxItem key={mode} checked={p.magnet === mode}
                        onCheckedChange={() => p.onMagnet(mode)}>{mode === 'off' ? 'Magnet off' : mode === 'weak' ? 'Weak magnet' : 'Strong magnet'}</DropdownMenuCheckboxItem>)}
                    <DropdownMenuSeparator />
                    <DropdownMenuCheckboxItem checked={p.snapIndicators} onCheckedChange={p.onSnapIndicators}>Snap to indicators</DropdownMenuCheckboxItem>
                </>)}
            </div>
            <div className={toolRowClass}>{btn(inherited('keepDrawing'),Pencil,p.onStay,p.stay)}</div>
            <div className={toolRowClass}>{btn(t('lockDrawings'),p.locked ? Lock : LockOpen,p.onLock,p.locked)}</div>
            <div className={toolRowClass}>
                {btn(t('hideDrawings'),p.hidden ? EyeOff : Eye,p.onHide,p.hidden)}
                {menu('Hide options',<>
                    <DropdownMenuCheckboxItem checked={p.hidden} onCheckedChange={p.onHide}>Drawings</DropdownMenuCheckboxItem>
                    {p.onHideIndicators && <DropdownMenuCheckboxItem checked={p.indicatorsHidden} onCheckedChange={p.onHideIndicators}>Indicators</DropdownMenuCheckboxItem>}
                    {p.onHideIndicators && <DropdownMenuCheckboxItem checked={p.hidden && p.indicatorsHidden}
                        onCheckedChange={next => { if (p.hidden !== next) p.onHide(); if (p.indicatorsHidden !== next) p.onHideIndicators?.(); }}>All</DropdownMenuCheckboxItem>}
                </>)}
            </div>
            {p.onSync && <div className={toolRowClass}>
                {btn('Sync drawings in this browser',Globe,p.onSync,p.sync)}
                {menu('Drawing sync options',<>
                    <DropdownMenuCheckboxItem checked={!p.sync} onCheckedChange={() => { if (p.sync) p.onSync?.(); }}>Do not sync</DropdownMenuCheckboxItem>
                    <DropdownMenuCheckboxItem checked={p.sync} onCheckedChange={() => { if (!p.sync) p.onSync?.(); }}>Sync in this browser</DropdownMenuCheckboxItem>
                </>)}
            </div>}
            {divider}
            <div className={toolRowClass}>
                {btn(t('clearDrawings'),Trash2,p.onClear,undefined,p.locked || !p.hasDrawings)}
                {menu('Remove options',<>
                    <DropdownMenuItem disabled={p.locked || !p.hasDrawings} onSelect={p.onClear}>Remove drawings</DropdownMenuItem>
                    {p.onRemoveIndicators && <DropdownMenuItem disabled={!p.hasIndicators} onSelect={p.onRemoveIndicators}>Remove indicators</DropdownMenuItem>}
                    {p.onRemoveIndicators && <DropdownMenuItem disabled={p.locked || (!p.hasDrawings && !p.hasIndicators)}
                        onSelect={() => { p.onClear(); p.onRemoveIndicators?.(); }}>Remove drawings and indicators</DropdownMenuItem>}
                </>)}
            </div>
        </div>
    );
}
