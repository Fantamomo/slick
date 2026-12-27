import type { PluginCategory, SettingsSchema } from '$slick';

export const id = 'VoteTrail';
export const pluginName = 'Vote Trail';
export const description = 'Show live anonymous vote changes between #meta replies.';
export const category: PluginCategory = 'hackclub';
export const authors = 'Fantamomo';
export const defaultEnabled = false;

export const settings = {
  groupChanges: {
    type: 'boolean',
    label: 'Group changes',
    description: 'Merge vote changes that land between the same two replies into one line',
    default: true,
  },
  showTime: {
    type: 'boolean',
    label: 'Show time',
    description: 'Show when the last change in each line happened.',
    default: true,
  },
} as const satisfies SettingsSchema;

export const CHANNEL_ID_META = 'C0188CY57PZ';
export const APP_ID_META_ANONYMOUS_VOTE = 'A08GT3TM7A4';

export type Counts = {
  up: number;
  down: number;
};

export type Change = Counts & {
  time: number;
  anchor: string;
};

export type Trail = {
  total?: Counts;
  changes: Change[];
  hidden: boolean;
  last: number;
};
