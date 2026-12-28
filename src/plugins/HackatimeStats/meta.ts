import type { PluginCategory, SettingsSchema } from '../../shared/settings.ts';

export const id = 'HackatimeStats';
export const pluginName = 'Hackatime Stats';
export const description =
  'Show Hackatime coding stats (today, total, daily average, streak, leaderboard rank) on profiles. Sends Slack user IDs to hackatime.hackclub.com.';
export const category: PluginCategory = 'hackclub';
export const authors = 'Fantamomo';
export const defaultEnabled = false;

export const settings = {
  showLeaderboard: {
    type: 'boolean',
    label: 'Show leaderboard ranks',
    description: "Downloads Hackatime's daily and weekly leaderboards (several hundred KB each).",
    default: true,
  },
  cacheMinutes: {
    type: 'number',
    label: 'Cache lifetime (minutes)',
    default: 10,
    min: 1,
    max: 1440,
  },
} as const satisfies SettingsSchema;

export type Period = 'daily' | 'weekly';

export type Stats = {
  totalSeconds: number | null;
  todaySeconds: number | null;
  dailyAverage: number | null;
  streak: number | null;
  hackatimeId: number | null;
};

export type Board = { ranks: [id: number, rank: number][]; count: number };
