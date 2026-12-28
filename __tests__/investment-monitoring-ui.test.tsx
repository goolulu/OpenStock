// @vitest-environment jsdom
import React from 'react';
import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import MonitoringWorkspace from '@/components/monitoring/MonitoringWorkspace';
import {defaultMonitorConfig,defaultMonitorGlobal,type MonitorTrack,type MonitorJob} from '@/lib/investment-monitoring';
vi.mock('next/link',()=>({default:({href,children,...props}:React.ComponentProps<'a'>)=><a href={href} {...props}>{children}</a>}));
const id='3fd1e075-bad7-468c-a5ae-05acb91db965',at='2026-12-28T06:00:00Z';
let t:MonitorTrack|undefined,j:MonitorJob|undefined;
const fetchMock=vi.fn(async(path:string,init?:RequestInit)=>{if(init?.method==='POST'){const b=JSON.parse(init.body as string);if(b.action==='add')t={id,symbol:b.symbol,company:b.company||b.symbol,revision:1,baseline:{capturedAt:at,research:null,decision:null},config:{...defaultMonitorConfig,cadence:b.cadence},createdAt:at,updatedAt:at,nextCheckAt:at};if(b.action==='scan')j={id:'job',trackId:id,symbol:'V',status:'queued',asOf:at.slice(0,10),createdAt:at,updatedAt:at,deep:b.deep,trigger:'manual',baseline:t!.baseline};if(b.action==='configure')t={...t!,config:b.config,revision:t!.revision+1};return Response.json(b.action==='scan'?j:t);}
 return Response.json(path.includes('?id=')?{track:t,snapshots:[],events:[],jobs:j?[j]:[],enabled:true,aiEnabled:true}:{items:t?[t]:[],events:[],jobs:j?[j]:[],settings:defaultMonitorGlobal,candidates:[],catalysts:[],enabled:true,aiEnabled:true});});
beforeEach(()=>{t=undefined;j=undefined;fetchMock.mockClear();vi.stubGlobal('fetch',fetchMock);});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('creates track from watchlist, opens detail, saves rules and submits async AI without approval or trading mutation',async()=>{
 render(<MonitoringWorkspace watchlist={[{symbol:'V',company:'Visa'}]}/>);await screen.findByText(/暂无匹配追踪/);fireEvent.click(screen.getByRole('button',{name:'Add tracking'}));fireEvent.change(screen.getByLabelText('候选标的'),{target:{value:'V'}});fireEvent.click(screen.getByRole('button',{name:'加入追踪'}));await screen.findByText(/V · Visa/);fireEvent.change(screen.getByLabelText('EPS 30日修正阈值 (%)'),{target:{value:'7'}});fireEvent.click(screen.getByRole('button',{name:'保存规则'}));await waitFor(()=>expect(t?.config.epsChangePct).toBe(7));fireEvent.click(screen.getByRole('button',{name:'AI 更新分析'}));await screen.findByText(/后台排队中/);expect(fetchMock.mock.calls.filter(c=>c[1]?.method==='POST').map(c=>JSON.parse(c[1]!.body as string).action)).toEqual(['add','configure','scan']);expect(t?.baseline.decision).toBeNull();
});
