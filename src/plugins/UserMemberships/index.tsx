import SlickPlugin from '$slick';
import * as meta from './meta.ts';
import { type Conversation, type Filter, FILTERS, pick } from './conversations.ts';
import { getActiveTeam } from '../../app/slack/localConfig.ts';

const PREVIEW = 20;

type Result = {
  conversations: Conversation[];
  truncated: boolean;
};
type ConversationResponse = {
  ok: boolean;
  channels?: Conversation[];
  response_metadata?: { next_cursor?: string };
};

export default class UserMemberships extends SlickPlugin<typeof meta.settings> {
  static readonly id = meta.id;
  static readonly pluginName = meta.pluginName;
  static readonly description = meta.description;
  static readonly category = meta.category;
  static readonly authors = meta.authors;
  static readonly defaultEnabled = meta.defaultEnabled;
  static readonly settings = meta.settings;
  static readonly requiredAPIs = ['redux', 'channels', 'members', 'elements'] as const;

  private cache = this.api.Cache<Result>(
    'memberships',
    () => Math.max(0, Number(this.config.cacheMinutes) || 0) * 60000,
    200,
  );

  start() {
    this.api.patchComponent<{ memberId?: string; isDeleted?: boolean }>(
      'RimetoProfileSections',
      (Original) => (props) => (
        <>
          <Original {...props} />
          {props.memberId ? <this.Section key={props.memberId} userId={props.memberId} /> : null}
        </>
      ),
    );

    this.injectStyle();
  }

  // see https://docs.slack.dev/reference/methods/users.conversations
  private async fetchAll(userId: string, onPage: (partial: Conversation[]) => void): Promise<Result> {
    const types = `public_channel,private_channel${this.config.includeDms ? ',mpim,im' : ''}`;
    const maxPages = this.config.maxPages;
    const conversations: Conversation[] = [];
    const seenCursors = new Set<string>();
    let cursor = '';
    for (let page = 0; page < maxPages; page++) {
      const params: Record<string, string> = { user: userId, types, limit: '999' };
      if (cursor) params.cursor = cursor;
      const response = await this.api.userAPI<ConversationResponse>('users.conversations', params, {
        rateLimitRetries: 3,
        signal: this.api.signal,
      });
      for (const c of response.channels ?? []) {
        if (c?.id) conversations.push(pick(c));
      }
      onPage([...conversations]);
      cursor = response.response_metadata?.next_cursor?.trim() ?? '';
      if (!cursor || seenCursors.has(cursor)) return { conversations, truncated: false };
      seenCursors.add(cursor);
    }
    return { conversations, truncated: true };
  }

  private routeTeam() {
    return location.pathname.match(/\/client\/([TE][A-Z0-9]+)/)?.[1] ?? '';
  }

  private Section = ({ userId }: { userId: string }) => {
    const key = this.routeTeam() + ':' + userId;
    const [attempt, setAttempt] = React.useState(0);
    const [state, setState] = React.useState<{ result?: Result; partial?: Conversation[]; error?: string }>(() => {
      const result = this.cache.peek(key);
      return result ? { result } : {};
    });
    const [filter, setFilter] = React.useState<Filter>('all');
    const [query, setQuery] = React.useState('');
    const [expanded, setExpanded] = React.useState(false);

    React.useEffect(() => {
      let live = true;
      if (attempt > 0) this.cache.forget(key);
      const cached = this.cache.peek(key);
      setState(cached ? { result: cached } : {});
      if (cached) return;
      this.cache
        .get(key, () => this.fetchAll(userId, (partial) => live && setState({ partial })))
        .then(
          (result) => live && this.api.isActive() && setState({ result }),
          (error) => {
            live && this.api.isActive() && setState({ error: error instanceof Error ? error.message : String(error) });
          },
        );
      return () => {
        live = false;
      };
    }, [key, attempt]);

    const wrap = (children: React.ReactNode) => (
      <div className="p-r_member_profile_section slick-user-memberships">{children}</div>
    );
    const head = (title: string, note?: string) => (
      <div className="slick-user-memberships__head">
        <span className="slick-user-memberships__heading">{title}</span>
        {note ? <span className="slick-user-memberships__note">{note}</span> : null}
      </div>
    );

    if (state.error) {
      return wrap(
        <>
          {head('Channels', `Couldn’t load (${state.error})`)}
          <button type="button" onClick={() => setAttempt(attempt + 1)}>
            Retry
          </button>
        </>,
      );
    }

    const all = state.result?.conversations;
    if (!all) return wrap(head('Channels', 'Loading...'));

    const isSelf = userId === this.api.members.getCurrentMemberId();
    const tests: Record<Filter, (c: Conversation) => boolean> = {
      all: () => true,
      public: (c) => !c.is_private && !c.is_im && !c.is_mpim,
      private: (c) => !!c.is_private && !c.is_im && !c.is_mpim,
      shared: (c) => isSelf || !!this.api.channels.getCachedChannel(c.id)?.is_member,
      created: (c) => !!c.creator && c.creator === userId,
      archived: (c) => !!c.is_archived,
      mpim: (c) => !!c.is_mpim,
      im: (c) => !!c.is_im,
    };
    const counts = Object.fromEntries(FILTERS.map(([id]) => [id, all.filter(tests[id]).length])) as Record<
      Filter,
      number
    >;
    const q = query.trim().toLowerCase();
    const matches = all
      .filter(tests[filter])
      .filter((c) => !q || (c.name ?? '').toLowerCase().includes(q))
      .toSorted((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
    const shown = q || expanded ? matches : matches.slice(0, PREVIEW);
    const note = state.result?.truncated ? 'Not all could be loaded' : undefined;

    return wrap(
      <>
        {head(`Channels (${counts.all.toLocaleString()}${state.result?.truncated ? '+' : ''})`, note)}
        {counts.all > 0 ? (
          <div className="slick-user-memberships__filters">
            {FILTERS.filter(([id]) => id === 'all' || counts[id] > 0).map(([id, name]) => (
              <button
                type="button"
                key={id}
                className="slick-user-memberships__chip"
                aria-pressed={filter === id}
                onClick={() => {
                  setFilter(filter === id ? 'all' : id);
                  setExpanded(false);
                }}
              >
                <span>{name}</span>
                <span className="slick-user-memberships__count">{counts[id].toLocaleString()}</span>
              </button>
            ))}
          </div>
        ) : null}
        {counts.all > 12 ? (
          <input
            className="slick-user-memberships__search"
            placeholder="Filter by name"
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
          />
        ) : null}
        {matches.length === 0 ? (
          <span className="slick-user-memberships__note">
            {counts.all === 0 ? 'No channels you can see.' : 'Nothing matches.'}
          </span>
        ) : (
          <div className="slick-user-memberships__list">
            {shown.map((c) => {
              const tags = [tests.created(c) ? 'creator' : '', c.is_archived ? 'archived' : ''].filter(Boolean);
              return (
                <div
                  key={c.id}
                  className={`slick-user-memberships__item${c.is_archived ? ' slick-user-memberships__item--archived' : ''}`}
                >
                  <this.Mention c={c} />
                  {tags.length ? <span className="slick-user-memberships__tag">({tags.join(', ')})</span> : null}
                </div>
              );
            })}
          </div>
        )}
        {!q && matches.length > PREVIEW ? (
          <div className="slick-user-memberships__more">
            <button type="button" className="c-link--button" onClick={() => setExpanded(!expanded)}>
              {expanded ? 'Show fewer' : `Show all ${matches.length.toLocaleString()}`}
            </button>
          </div>
        ) : null}
      </>,
    );
  };

  private Mention = ({ c }: { c: Conversation }) => {
    const Mrkdwn = this.api.elements.MrkdwnElement;
    if (c.is_im && c.user) {
      const member = this.api.members.useMember(c.user);
      const name = member?.profile?.display_name || member?.real_name || member?.name || c.user;
      const params = new URLSearchParams({ team: getActiveTeam()?.id ?? '', id: c.id });
      return (
        <a className="c-link" href={`slack://channel?${params}`} onClick={this.openDm}>
          @{name}
        </a>
      );
    }
    const text = c.is_im && c.user ? `<@${c.user}>` : `<#${c.id}>`;
    if (!Mrkdwn) return <span>{c.name ?? c.user ?? c.id}</span>;
    return <Mrkdwn text={text} />;
  };

  private openDm = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void this.api.redux.dispatchThunk('handleDeepLink', { uri: event.currentTarget.href });
  };

  private injectStyle() {
    this.api.setStyle(`
      .slick-user-memberships {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 16px;
      }
      .slick-user-memberships__head {
        display: flex;
        align-items: baseline;
        gap: 8px;
      }
      .slick-user-memberships__heading {
        font-weight: 700;
      }
      .slick-user-memberships__note,
      .slick-user-memberships__tag,
      .slick-user-memberships__count {
        opacity: 0.6;
        font-size: 12px;
      }
      .slick-user-memberships__filters {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      .slick-user-memberships__chip {
        display: flex;
        gap: 4px;
        padding: 2px 8px;
        border: 1px solid rgba(var(--sk_foreground_low, 29, 28, 29), 0.13);
        border-radius: 12px;
        background: none;
        color: inherit;
        font-size: 12px;
        cursor: pointer;
      }
      .slick-user-memberships__chip[aria-pressed='true'] {
        background: rgba(var(--sk_highlight, 18, 100, 163), 0.1);
        border-color: rgba(var(--sk_highlight, 18, 100, 163), 1);
      }
      .slick-user-memberships__search {
        padding: 4px 8px;
        border: 1px solid rgba(var(--sk_foreground_low, 29, 28, 29), 0.13);
        border-radius: 6px;
        background: none;
        color: inherit;
        font-size: 13px;
      }
      .slick-user-memberships__list {
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .slick-user-memberships__item {
        display: flex;
        align-items: baseline;
        gap: 6px;
      }
      .slick-user-memberships__item--archived {
        opacity: 0.6;
      }
    `);
  }
}
