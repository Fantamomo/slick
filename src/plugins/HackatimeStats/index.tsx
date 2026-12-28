import { SlickPlugin } from '$slick';
import { duration, topPercent } from './format.ts';
import * as meta from './meta.ts';

type Rank = { rank: number; topPercent: number };
type Ranks = Map<number, number> & { count: number };

const Icon = ({ children }: { children: React.ReactNode }) => (
  <svg
    width={14}
    height={14}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className="slick-hackatime__icon"
  >
    {children}
  </svg>
);
const icons = {
  code: () => (
    <Icon>
      <polyline points="16 18 22 12 16 6" />
      <polyline points="8 6 2 12 8 18" />
    </Icon>
  ),
  clock: () => (
    <Icon>
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </Icon>
  ),
  sun: () => (
    <Icon>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M2 12h2M20 12h2" />
      <path d="m4.93 4.93 1.41 1.41M17.66 17.66l1.41 1.41M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </Icon>
  ),
  average: () => (
    <Icon>
      <path d="M3 3v16a2 2 0 0 0 2 2h16" />
      <path d="m19 9-5 5-4-4-3 3" />
    </Icon>
  ),
  streak: () => (
    <Icon>
      <path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" />
    </Icon>
  ),
  trophy: () => (
    <Icon>
      <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
      <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
      <path d="M4 22h16" />
      <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
      <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
      <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
    </Icon>
  ),
};

export default class HackatimeStats extends SlickPlugin<typeof meta.settings> {
  static readonly id = meta.id;
  static readonly pluginName = meta.pluginName;
  static readonly description = meta.description;
  static readonly category = meta.category;
  static readonly authors = meta.authors;
  static readonly defaultEnabled = meta.defaultEnabled;
  static readonly settings = meta.settings;
  static readonly requiredAPIs = [] as const;

  private get ttl() {
    return (Number(this.config.cacheMinutes) || 10) * 60_000;
  }

  // missing or private profiles are cached too, so closed profiles don't refetch on every open
  private stats = this.api.Cache<meta.Stats | null>('stats', () => this.ttl, 500);
  private boards = new Map<meta.Period, { at: number; board: Promise<Ranks | null> }>();

  start() {
    this.api.patchComponent<{ memberId?: string; isDeleted?: boolean }>(
      'RimetoProfileSections',
      (Original) => (props) => (
        <>
          <Original {...props} />
          {props.memberId && /^[UW][A-Z0-9]+$/.test(props.memberId) && !props.isDeleted ? (
            <this.Section key={props.memberId} userId={props.memberId} />
          ) : null}
        </>
      ),
    );
    this.api.setStyle(`
      .slick-hackatime { display: block; padding: 16px 20px 12px; box-sizing: border-box; text-align: left; }
      .slick-hackatime__head { display: flex; align-items: center; gap: 6px; margin-bottom: 8px; font-weight: 900; font-size: 15px; }
      .slick-hackatime__row { display: flex; align-items: center; gap: 8px; font-size: 13px; line-height: 22px; }
      .slick-hackatime__icon { flex-shrink: 0; color: var(--sk_foreground_low, #616061); }
      .slick-hackatime__head .slick-hackatime__icon { color: inherit; }
    `);
  }

  stop() {
    this.boards.clear();
  }

  private loadStats(userId: string): Promise<meta.Stats | null> {
    return this.stats.get(userId, () => {
      const start = new Date();
      start.setHours(0, 0, 0, 0);
      return this.api.main.call<meta.Stats | null>('stats', userId, start.toISOString());
    });
  }

  private loadBoard(period: meta.Period): Promise<Ranks | null> {
    const cached = this.boards.get(period);
    if (cached && Date.now() - cached.at < this.ttl) return cached.board;
    const board = this.api.main.call<meta.Board | null>('leaderboard', period).then((result) => {
      if (!result) return null;
      return Object.assign(new Map(result.ranks), { count: result.count });
    });
    // a failed download is retried on the next profile instead of being cached
    board.catch(() => this.boards.get(period)?.board === board && this.boards.delete(period));
    this.boards.set(period, { at: Date.now(), board });
    return board;
  }

  private async rank(period: meta.Period, id: number): Promise<Rank | null> {
    const board = await this.loadBoard(period).catch(() => null);
    const rank = board?.get(id);
    if (!board || rank === undefined) return null;
    return { rank, topPercent: topPercent(rank, board.count) };
  }

  private Row = ({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) => (
    <div className="slick-hackatime__row">
      {icon}
      <span>
        {label}: <strong>{value}</strong>
      </span>
    </div>
  );

  private Section = ({ userId }: { userId: string }) => {
    const [stats, setStats] = React.useState<meta.Stats | null | undefined>(() => this.stats.peek(userId));
    const [ranks, setRanks] = React.useState<{ daily: Rank | null; weekly: Rank | null } | null>(null);

    React.useEffect(() => {
      let live = true;
      this.loadStats(userId).then(
        (value) => {
          if (!live || !this.api.isActive()) return;
          setStats(value);
          const id = value?.hackatimeId;
          if (!id || this.config.showLeaderboard === false) return;
          void Promise.all([this.rank('daily', id), this.rank('weekly', id)]).then(([daily, weekly]) => {
            if (live && this.api.isActive()) setRanks({ daily, weekly });
          });
        },
        () => live && setStats(null),
      );
      return () => {
        live = false;
      };
    }, [userId]);

    if (!stats || (stats.totalSeconds === null && stats.todaySeconds === null)) return null;
    const rankText = (r: Rank) => `#${r.rank.toLocaleString()} (Top ${r.topPercent}%)`;

    return (
      <div className="p-r_member_profile_section slick-hackatime">
        <div className="p-r_member_profile_section_content">
          <div className="slick-hackatime__head">
            {icons.code()}
            Hackatime
          </div>
          {stats.todaySeconds !== null ? (
            <this.Row icon={icons.sun()} label="Today" value={duration(stats.todaySeconds)} />
          ) : null}
          {stats.totalSeconds !== null ? (
            <this.Row icon={icons.clock()} label="Total" value={duration(stats.totalSeconds)} />
          ) : null}
          {stats.dailyAverage !== null ? (
            <this.Row icon={icons.average()} label="Daily average" value={duration(stats.dailyAverage)} />
          ) : null}
          {stats.streak !== null ? (
            <this.Row
              icon={icons.streak()}
              label="Streak"
              value={`${stats.streak} ${stats.streak === 1 ? 'day' : 'days'}`}
            />
          ) : null}
          {ranks?.daily ? (
            <this.Row icon={icons.trophy()} label="Daily leaderboard" value={rankText(ranks.daily)} />
          ) : null}
          {ranks?.weekly ? (
            <this.Row icon={icons.trophy()} label="Weekly leaderboard" value={rankText(ranks.weekly)} />
          ) : null}
        </div>
      </div>
    );
  };
}
