import 'server-only';
import { connectToDatabase } from '@/database/mongoose';
import { hasFmpCompanyData } from '@/lib/markets';
import { canStartBackgroundFmpRequest } from '@/lib/fmp-client';
import { normalizeFmpNews, toFmpSymbol } from '@/lib/fmp';
import { normalizeAlphaiNews } from '@/lib/actions/alphai.helpers';
import { createStockNewsService } from '@/lib/stock-news-core';
import type { Db } from 'mongodb';
const initialized=new WeakMap<Db,Promise<unknown>>();
export async function getStockNewsService(){
    const db=(await connectToDatabase()).connection.db;if(!db)throw new Error('News cache unavailable');
    const service=createStockNewsService(db,{toFmpSymbol,normalizeFmpNews,normalizeAlphaiNews,eligible:hasFmpCompanyData},{canStartPrimary:()=>Boolean(process.env.FMP_NEWS_API_KEY?.trim())||canStartBackgroundFmpRequest()});
    let ready=initialized.get(db);if(!ready){ready=service.ensureIndexes().catch(e=>{initialized.delete(db);throw e;});initialized.set(db,ready);}await ready;
    return service;
}
