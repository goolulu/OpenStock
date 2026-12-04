import { describe, expect, it } from 'vitest';
import { earningsFilingUrl, parseSubmissions } from '@/lib/seo/edgar';

const accession = '0001018724-26-000038';
const expected = 'https://www.sec.gov/Archives/edgar/data/1018724/000101872426000038/0001018724-26-000038-index.htm';

describe('earnings SEC links', () => {
    it('matches the actual AMZN 8-K item 2.02, not another form or a different date', () => {
        const f = parseSubmissions('0001018724',{ filings:{ recent:{
            form:['8-K','8-K','10-Q'],
            items:['5.02','2.02,9.01','2.02'],
            filingDate:['2026-10-29','2026-10-29','2026-10-30'],
            reportDate:['2026-10-29','2026-10-29','2026-09-30'],
            accessionNumber:['0001018724-26-000037',accession,'0001018724-26-000039'],
        } } });
        expect(earningsFilingUrl(f.earnings,'2026-10-29')).toBe(expected);
        expect(earningsFilingUrl(f.earnings,'2026-09-30')).toBeUndefined();
        expect(earningsFilingUrl(f.earnings,'2026-10-28')).toBeUndefined();
    });

    it('uses a delayed filing only when the official report date matches, and rejects ambiguous links', () => {
        const a = { filed:'2026-10-30', reported:'2026-10-29', url:expected };
        expect(earningsFilingUrl([a],'2026-10-29')).toBe(expected);
        expect(earningsFilingUrl([{ ...a, reported:undefined }],'2026-10-29')).toBeUndefined();
        expect(earningsFilingUrl([a,{ ...a, url:expected.replace('000038','000045') }],'2026-10-29')).toBeUndefined();
    });

    it('does not generate an archive URL from invalid filings', () => {
        const f = parseSubmissions('0001018724',{ filings:{ recent:{
            form:['8-K'], items:['2.02'], filingDate:['2026-10-29'],
            accessionNumber:['../untrusted'],
        } } });
        expect(f.earnings).toEqual([]);
    });
});
