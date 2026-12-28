import {expect,it} from 'vitest';
import {captureWebSearch,type ResearchTrace} from '@/lib/decision-public-research';
it('retains completed web open evidence across item updates and final replay, not snippets or pending opens',()=>{
 const trace:ResearchTrace={webCalls:0,webUrls:[],openedWebUrls:[],mcpEvidence:[]};
 const seen=new Set<string>(),started=new Map<string,Record<string,unknown>>();
 captureWebSearch(trace,{id:'a',action:{type:'openPage',url:'https://example.com/filing'}},false,seen,started);
 expect(trace.openedWebUrls).toEqual([]);
 captureWebSearch(trace,{id:'a',action:null},true,seen,started);
 expect(trace.openedWebUrls).toEqual(['https://example.com/filing']);
 captureWebSearch(trace,{id:'b',action:{type:'search'},results:[{url:'https://example.com/snippet'}]},true,seen,started);
 expect(trace.webUrls).toContain('https://example.com/snippet');expect(trace.openedWebUrls).not.toContain('https://example.com/snippet');
 captureWebSearch(trace,{id:'b',action:{type:'openPage',url:'https://example.com/actual'}},true,seen,started);
 expect(trace.openedWebUrls).toContain('https://example.com/actual');
 expect(trace.webCalls).toBe(2);
});
