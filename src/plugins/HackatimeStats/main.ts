import type { MainCtx, SlickMainPlugin } from '$slick';
import { id, type Board, type Stats } from './meta.ts';

const API = 'https://hackatime.hackclub.com/api/v1';
const USER_ID = /^[UW][A-Z0-9]+$/;

type StatsResponse = {
  data?: { total_seconds?: number; daily_average?: number; streak?: number; user_id?: string | number };
};
type LeaderboardResponse = { entries?: { rank: number; user?: { id?: number } }[] };

async function get<T>(ctx: MainCtx, path: string): Promise<T | null> {
  const { status, body } = await ctx.net.fetch(`${API}${path}`);
  if (status === 403 || status === 404 || status === 503) return null;
  if (status < 200 || status >= 300) throw new Error(`Hackatime answered ${status}`);
  return JSON.parse(body) as T;
}

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

export default {
  id,
  capabilities: ['net'],
  rpc: {
    async stats(ctx, [userId, startDate]): Promise<Stats | null> {
      if (typeof userId !== 'string' || !USER_ID.test(userId)) throw new Error('bad user id');
      if (typeof startDate !== 'string' || Number.isNaN(Date.parse(startDate))) throw new Error('bad start date');
      const today = new URLSearchParams({ total_seconds: 'true', start_date: startDate });
      const [totals, todays] = await Promise.all([
        get<StatsResponse>(ctx, `/users/${userId}/stats?features=,`).catch(() => null),
        get<{ total_seconds?: number }>(ctx, `/users/${userId}/stats?${today}`).catch(() => null),
      ]);
      const data = totals?.data;
      const todaySeconds = num(todays?.total_seconds);
      if (!data && todaySeconds === null) return null;
      const hackatimeId = Number(data?.user_id);
      return {
        totalSeconds: num(data?.total_seconds),
        todaySeconds,
        dailyAverage: num(data?.daily_average),
        streak: num(data?.streak),
        hackatimeId: Number.isFinite(hackatimeId) && hackatimeId > 0 ? hackatimeId : null,
      };
    },

    async leaderboard(ctx, [period]): Promise<Board | null> {
      if (period !== 'daily' && period !== 'weekly') throw new Error('bad period');
      const entries = (await get<LeaderboardResponse>(ctx, `/leaderboard/${period}`))?.entries ?? [];
      if (!entries.length) return null;
      const ranks: Board['ranks'] = [];
      for (const entry of entries) if (typeof entry.user?.id === 'number') ranks.push([entry.user.id, entry.rank]);
      return { ranks, count: entries.length };
    },
  },
} satisfies SlickMainPlugin;
