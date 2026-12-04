import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/better-auth/auth';
import { normalizeChartDate } from '@/lib/chart-bars';
import { calendarWeek, easternCalendarDate, weekInRange } from '@/lib/earnings-calendar';
import { isRateLimited } from '@/lib/rate-limit';
import { getEarningsCalendar } from '@/lib/services/earnings-calendar';

export async function GET(request: NextRequest) {
    const user = (await getSession())?.user;
    if (!user) return NextResponse.json({ error:'unauthorized' }, { status:401 });
    const week = normalizeChartDate(request.nextUrl.searchParams.get('week'));
    if (!week || calendarWeek(week) !== week || !weekInRange(week, calendarWeek(easternCalendarDate()))) {
        return NextResponse.json({ error:'invalid_week' }, { status:400 });
    }
    if (await isRateLimited(`earnings-calendar:user:${user.id}`, 30, 60)) {
        return NextResponse.json({ error:'rate_limited' }, { status:429 });
    }
    try {
        const calendar = await getEarningsCalendar(week);
        if (!calendar) return NextResponse.json({ error:'not_synced' }, { status:503 });
        return NextResponse.json({ week, ...calendar }, { headers:{ 'Cache-Control':'private, max-age=120' } });
    } catch {
        return NextResponse.json({ error:'unavailable' }, { status:502 });
    }
}
