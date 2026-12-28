import type { PluginCategory, SettingsSchema } from '../../shared/settings.ts';

export const id = 'UserMemberships';
export const pluginName = 'User Memberships';
export const description = 'Shows the channels and conversations a user is a member of in their profile.';
export const authors = 'Fantamomo';
export const category: PluginCategory = 'people';
export const defaultEnabled = false;

export const settings = {
  includeDms: {
    type: 'boolean',
    label: 'Include group DMs and DMs',
    default: true,
  },
  cacheMinutes: {
    type: 'number',
    label: 'Cache lifetime (Minutes)',
    default: 30,
    min: 1,
    max: 1440,
  },
  maxPages: {
    type: 'number',
    label: 'Maximum pages',
    description: 'Stop after this many pages of conversations',
    default: 50,
    min: 1,
    max: 100,
  },
} as const satisfies SettingsSchema;
