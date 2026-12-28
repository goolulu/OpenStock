import {beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({fetch:vi.fn(),db:vi.fn()}));
vi.mock('@/lib/fmp-client',()=>({fetchFmp:m.fetch,hasFmpKey:()=>true}));
vi.mock('@/database/mongoose',()=>({connectToDatabase:async()=>({connection:{db:{collection:()=>({findOne:m.db})}}})}));
import {getCompanyResearchData} from '@/lib/services/mcp-company-research';
beforeEach(()=>{vi.clearAllMocks();m.db.mockResolvedValue({articles:[]});});
it('returns public ticker scoped actual statements, dates, currency and fields only, omits missing and unrelated rows',async()=>{
 m.fetch.mockImplementation(async(path:string)=>path==='profile'?[{symbol:'V',companyName:'Visa',description:'Test',apikey:'secret'}]:path==='income-statement'?[{symbol:'V',date:'2026-09-30',reportedCurrency:'USD',filingDate:'2026-11-01',revenue:123,netIncome:null},{symbol:'OTHER',date:'2026-09-30',reportedCurrency:'USD',revenue:999}]:[]);
 const data=await getCompanyResearchData('V');expect(data.symbol).toBe('V');expect(data.financials).toHaveLength(1);
 expect(data.financials[0]).toMatchObject({periodEnd:'2026-09-30',currency:'USD',filingDate:'2026-11-01',metrics:{revenue:123}});
 expect(data.financials[0].metrics).not.toHaveProperty('netIncome');
 expect(JSON.stringify(data)).not.toContain('secret');expect(JSON.stringify(data)).not.toContain('999');
 expect(m.fetch.mock.calls.every(c=>c[1].symbol==='V')).toBe(true);
});
