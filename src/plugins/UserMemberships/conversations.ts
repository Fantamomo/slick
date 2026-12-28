export type Conversation = {
  id: string;
  name?: string;
  user?: string;
  creator?: string;
  is_private?: boolean;
  is_im?: boolean;
  is_mpim?: boolean;
  is_archived?: boolean;
};

export type Filter =
  | 'all' // all channels
  | 'public' // public channels
  | 'private' // private channels
  | 'shared' // channels you and the other person share
  | 'created' // channels the user created
  | 'archived' // channels that are archived
  | 'mpim' // group DMs
  | 'im'; // just DMs

export const FILTERS: [Filter, string][] = [
  ['all', 'All'],
  ['public', 'Public'],
  ['private', 'Private'],
  ['shared', 'Shared'],
  ['created', 'Created'],
  ['archived', 'Archived'],
  ['mpim', 'Group DMs'],
  ['im', 'DMs'],
];

const KEEP: (keyof Conversation)[] = ['id', 'name', 'user', 'creator', 'is_private', 'is_im', 'is_mpim', 'is_archived'];

export function pick(conversation: Conversation): Conversation {
  return Object.fromEntries(KEEP.map((k) => [k, conversation[k]])) as Conversation;
}

export function activeTeamId(): string {
  const routed = /^\/client\/([^/]+)/.exec(location.pathname)?.[1];
  if (routed) return decodeURIComponent(routed);
  try {
    return JSON.parse(localStorage.getItem('localConfig_v2') || '{}').lastActiveTeamId ?? '';
  } catch {
    return '';
  }
}
