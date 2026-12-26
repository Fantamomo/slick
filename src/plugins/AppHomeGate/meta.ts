import type { PluginCategory, SettingsSchema } from '../../shared/settings.ts';

export const id = 'AppHomeGate';
export const pluginName = 'App Home Gate';
export const description =
  'Holds back the event Slack sends to an app when you open it, until you approve it.';
export const category: PluginCategory = 'privacy';
export const authors = 'Fantamomo';
export const defaultEnabled = false;

export const settings = {} as const satisfies SettingsSchema;

export type PendingRequest = {
  method: string;
  params: Record<string, string | Blob>;
  seq: number;
};

export type TabBarProps = {
  channelId?: string;
  tabs?: { autoClogProps?: { appId?: string } }[];
};
