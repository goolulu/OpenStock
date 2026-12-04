/** Stable IDs for the native toolbar. Legacy drawing IDs remain in the primitive. */
export const extendedTools = {
    horizontalRay: 1, crossLine: 1, extendedLine: 2, infoLine: 2, trendAngle: 2,
    parallelChannel: 3, flatChannel: 3, disjointChannel: 3, regression: 2,
    pitchfork: 3, insidePitchfork: 3, schiffPitchfork: 3, modifiedSchiff: 3,
    fibExtension: 3, fibChannel: 3, fibTime: 2, trendFibTime: 3, fibFan: 2,
    fibCircles: 2, fibSpiral: 2, fibArcs: 2, fibWedge: 3, pitchfan: 3, gannBox: 2, gannSquare: 2, gannSquareFixed: 2, gannFan: 2,
    abcd: 4, xabcd: 5, cypher: 5, headShoulders: 7, trianglePattern: 4,
    threeDrives: 6, elliottImpulse: 6, elliottCorrection: 4, elliottTriangle: 6,
    elliottDouble: 4, elliottTriple: 6, cyclicLines: 2, timeCycles: 2, sineLine: 2,
    longPosition: 3, shortPosition: 3, forecastLine: 2, sector: 3, ghostFeed: Infinity, anchoredVwap: 1,
    priceRange: 2, dateRange: 2, datePriceRange: 2,
    arrow: 2, arrowMarker: 2, arrowUp: 1, arrowDown: 1, arrowLeft: 1, arrowRight: 1, flagMark: 1,
    rotatedRectangle: 3, circle: 2, ellipse: 2, triangle: 3, arc: 3, curve: 3, doubleCurve: 4,
    path: Infinity, polyline: Infinity,
    text: 1, anchoredText: 1, anchoredNote: 1, image: 2, priceNote: 1, pin: 1, table: 1, callout: 1, comment: 1, priceLabel: 1, signpost: 1, sticker: 1,
} as const;

export type ExtendedTool = keyof typeof extendedTools;

export function isExtendedTool(tool: string): tool is ExtendedTool {
    return Object.hasOwn(extendedTools, tool);
}

export const textTools = new Set<ExtendedTool>(['text', 'anchoredText', 'anchoredNote', 'priceNote', 'pin', 'table', 'callout', 'comment', 'signpost']);
export const patternLabels: Partial<Record<ExtendedTool, string[]>> = {
    abcd: ['A','B','C','D'], xabcd: ['X','A','B','C','D'], cypher: ['X','A','B','C','D'],
    headShoulders: ['', 'LS', '', 'H', '', 'RS', ''],
    trianglePattern: ['A','B','C','D'], threeDrives: ['','1','A','2','B','3'],
    elliottImpulse: ['0','1','2','3','4','5'], elliottCorrection: ['0','A','B','C'],
    elliottTriangle: ['0','A','B','C','D','E'], elliottDouble: ['0','W','X','Y'],
    elliottTriple: ['0','W','X','Y','X','Z'],
};
