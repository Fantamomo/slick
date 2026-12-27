import SlickPlugin, { type SlackMessage } from '$slick';
import * as meta from './meta';
import { CHANNEL_ID_META } from './meta';

const STORAGE_KEY = 'trails';

type MessageLike = {
  ts?: string;
  thread_ts?: string;
  text?: unknown;
  blocks?: unknown;
  attachments?: unknown;
  hidden?: unknown;
  subtype?: unknown;
  app_id?: unknown;
  bot_profile?: { app_id?: unknown } | unknown;
};

export default class VoteTrail extends SlickPlugin<typeof meta.settings> {
  static readonly id = meta.id;
  static readonly pluginName = meta.pluginName;
  static readonly description = meta.description;
  static readonly category = meta.category;
  static readonly defaultEnabled = meta.defaultEnabled;
  static readonly requiredAPIs = ['rtm', 'redux', 'elements'] as const;
  static readonly liveSettings = ['groupChanges', 'showTime'];

  private trails = new Map<string, meta.Trail>();
  private listeners = new Set<() => void>();
  private version = 0;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private dirty = false;

  private subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  private emit() {
    if (!this.api.isActive()) return;
    this.version++;
    this.listeners.forEach((fn) => fn());
  }

  private changed() {
    this.emit();
    clearTimeout(this.saveTimer);
    this.dirty = true;
    this.saveTimer = setTimeout(() => void this.save(), 2000);
  }

  private snapshot = () => this.version;

  start(): void | Promise<void> {
    this.injectStyle();
    this.api.rtm.on('message_changed', (e) => this.onChange(e));
    this.api.patchComponent<{
      msg?: SlackMessage;
      message?: SlackMessage;
      channelId?: string;
    }>('ThreadReplyGeneric', (Original) => (props) => {
      React.useSyncExternalStore(this.subscribe, this.snapshot);
      const message = props.msg ?? props.message;
      const channel = message?.channel ?? props.channelId;
      if (channel !== CHANNEL_ID_META || !message?.ts) return <Original {...props} />;
      this.baseline(message);
      const thread = message.thread_ts;
      if (!thread) return <Original {...props} />;
      const trail = this.trails.get(thread);
      if (!trail?.changes.length) return <Original {...props} />;
      const last = trail.changes.at(-1)!;
      const here = trail.hidden
        ? last.anchor === message.ts
          ? [last]
          : []
        : trail.changes.filter((change) => change.anchor === message.ts);
      if (!here.length) return <Original {...props} />;
      return (
        <>
          <Original {...props} />
          {here.map((change) => (
            <this.Line key={`${change.anchor}-${change.time}`} trail={trail} change={change} />
          ))}
        </>
      );
    });
    void this.load();
  }

  onSettingsChange() {
    this.emit();
  }

  async stop() {
    clearTimeout(this.saveTimer);
    await this.save();
  }

  private async load() {
    const stored = await this.api.storage.get<[string, meta.Trail][]>(STORAGE_KEY, []);
    if (!this.api.isActive() || !Array.isArray(stored)) return;
    const live = this.trails;
    this.trails = new Map(stored.filter(([key, trail]) => typeof key === 'string' && Array.isArray(trail?.changes)));
    for (const [key, trail] of live) {
      const old = this.trails.get(key);
      this.trails.delete(key);
      this.trails.set(key, old ? this.merge(old, trail) : trail);
    }
    while (this.trails.size > 100) this.trails.delete(this.trails.keys().next().value!);
    this.emit();
  }

  private merge(old: meta.Trail, live: meta.Trail): meta.Trail {
    const changes = [
      ...old.changes.filter((change) => change.time < (live.changes[0]?.time ?? Infinity)),
      ...live.changes,
    ];
    return {
      total: live.total ?? old.total,
      changes: changes.slice(-100),
      hidden: old.hidden,
      last: Math.max(old.last, live.last),
    };
  }

  private async save() {
    if (!this.dirty) return;
    this.dirty = false;
    if (!(await this.api.storage.set(STORAGE_KEY, [...this.trails]))) {
      this.dirty = true;
      this.log('could not save vote trails');
    }
  }

  private Line = ({ trail, change }: { trail: meta.Trail; change: meta.Change }) => {
    const { Button } = this.api.elements;
    const toggle = () => {
      trail.hidden = !trail.hidden;
      this.changed();
    };
    const index = trail.changes.findIndex((c) => c.time === change.time);
    return (
      <div className="slick-vote-trail" role="note">
        {!trail.hidden && (
          <>
            <span className="slick-vote-trail__label">Votes</span>
            {change.up !== 0 && (
              <span className="slick-vote-trail__pill" aria-label={`Upvotes ${this.signed(change.up)}`}>
                ↑ {this.signed(change.up)}
              </span>
            )}
            {change.down !== 0 && (
              <span className="slick-vote-trail__pill" aria-label={`Downvotes ${this.signed(change.down)}`}>
                ↓ {this.signed(change.down)}
              </span>
            )}
            {this.config.showTime !== false && (
              <span className="slick-vote-trail__time">
                {new Date(change.time * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
            <span className="slick-vote-trail__rule" />
          </>
        )}
        {(!trail.hidden || index === 0 || index === trail.changes.length - 1) && (
          <Button htmlType="button" size="small" type="ghost" aria-expanded={!trail.hidden} onClick={toggle}>
            {trail.hidden ? 'Show vote changes' : 'Hide'}
          </Button>
        )}
      </div>
    );
  };

  private signed(n: number): string {
    return n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0';
  }

  private isVote(message: SlackMessage) {
    if (!message) return false;
    const appId = message?.app_id ?? message?.bot_profile?.app_id;
    return appId === meta.APP_ID_META_ANONYMOUS_VOTE;
  }

  private onChange(event: Record<string, any>) {
    const channel = event.channel ?? event.channel_id;
    if (channel !== meta.CHANNEL_ID_META) return;
    const message = event.message as SlackMessage;
    const previous = event.previous_message as SlackMessage;
    if (!message?.ts) return;
    const cached = this.api.redux.getRawState()?.messages?.[channel]?.[message.ts];
    if (!this.isVote(message) && !this.isVote(previous) && !this.isVote(cached)) return;
    const thread = message.thread_ts ?? previous?.thread_ts ?? cached?.thread_ts;
    const next = this.counts(message);
    if (!thread || !next) return;

    const time =
      Number(event.event_ts) || Number((message.edited as { ts?: string } | undefined)?.ts) || Date.now() / 1000;
    const messages = this.api.redux.getRawState()?.messages?.[channel] ?? {};
    const anchor = this.anchorFor(messages, thread, message.ts, time);
    const trail = this.trailFor(thread);
    if (this.record(trail, next, this.counts(previous) ?? this.counts(cached), anchor, time)) this.changed();
  }

  private counts(message: MessageLike | undefined) {
    if (!message) return;
    const parts: string[] = [];
    JSON.stringify([message.blocks, message.attachments, message.text], (_, value) => {
      if (typeof value === 'string') parts.push(value);
      return value;
    });
    const text = parts.join('\n').replace(/[*_`]/g, '');
    const up = text.match(/Upvotes:\s*([\d,]+)/i);
    const down = text.match(/Downvotes:\s*([\d,]+)/i);
    if (!up || !down) return;
    return { up: Number(up[1].replaceAll(',', '')), down: Number(down[1].replaceAll(',', '')) } as meta.Counts;
  }

  private record(
    trail: meta.Trail,
    next: meta.Counts,
    previous: meta.Counts | undefined,
    anchor: string,
    time: number,
  ) {
    if (time <= trail.last) return false;
    const prev = previous ?? trail.total;
    trail.total = next;
    trail.last = time;
    if (!prev) return false;
    const up = next.up - prev.up;
    const down = next.down - prev.down;
    if (!up && !down) return false;
    const last = trail.changes.at(-1);
    if (this.config.groupChanges && last?.anchor === anchor) {
      last.up += up;
      last.down += down;
      last.time = time;
      if (!last.up && !last.down) trail.changes.pop();
    } else trail.changes.push({ anchor, up, down, time });
    if (trail.changes.length > 100) trail.changes.splice(0, trail.changes.length - 100);
    return true;
  }

  private trailFor(key: string) {
    let trail = this.trails.get(key);
    if (!trail) {
      trail = { changes: [], hidden: false, last: 0 };
      this.trails.set(key, trail);
      while (this.trails.size > 100) this.trails.delete(this.trails.keys().next().value!);
    }
    return trail;
  }

  private baseline(message: SlackMessage | undefined) {
    if (!message?.thread_ts || !this.isVote(message)) return;
    const key = message.thread_ts;
    if (this.trails.get(key)?.total) return;
    const total = this.counts(message);
    if (total) this.trailFor(key).total = total;
  }

  private anchorFor(messages: Record<string, MessageLike>, thread: string, voteTs: string, time: number) {
    let anchor = voteTs;
    for (const ts in messages) {
      const message = messages[ts];
      if (+ts > +anchor && +ts <= time && message?.thread_ts === thread && !message?.hidden) {
        anchor = ts;
      }
    }
    return anchor;
  }

  private injectStyle() {
    this.api.setStyle(`
      .slick-vote-trail {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        margin: 4px 16px 4px 60px;
        font-size: 13px;
        line-height: 20px;
        font-variant-numeric: tabular-nums;
      }
      .slick-vote-trail__label { font-weight: 600; }
      .slick-vote-trail__pill {
        border-radius: 12px;
        padding: 1px 8px;
        font-weight: 600;
        background: rgba(var(--sk_foreground_max_solid, 128, 128, 128), 0.09);
      }
      .slick-vote-trail__time { opacity: 0.75; font-size: 12px; }
      .slick-vote-trail__rule { flex: 1; min-width: 16px; border-top: 1px solid currentColor; opacity: 0.16; }
    `);
  }
}
