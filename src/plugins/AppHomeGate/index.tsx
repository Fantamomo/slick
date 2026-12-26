// stops the client from sending the https://docs.slack.dev/reference/events/app_home_opened event
// to the app
// when you open an app in slack, the client calls the '/api/apps.home.dispatchOpenEvent' that tells slack servers
// to send the 'app_home_opened' event to the app, this plugin blocks the event and holds it back,
// while it does that it tells the client that everything is fine and that the methode has finished successfully
// when the user clicks 'Approve' (or any of the other options), we construct the latest request with all params again
// and send it to slack

import { SlickPlugin } from '$slick';
import * as meta from './meta.ts';

const TARGET_PATH = '/api/apps.home.dispatchOpenEvent';
const ALLOW_DURATION = 60 * 60 * 1000;
const ALWAYS_KEY = 'alwaysAllow';
const MOCKED_PROPS = ['readyState', 'status', 'statusText', 'responseText', 'response', 'responseURL'];

export default class AppHomeGate extends SlickPlugin<typeof meta.settings> {
  static readonly id = meta.id;
  static readonly pluginName = meta.pluginName;
  static readonly description = meta.description;
  static readonly category = meta.category;
  static readonly authors = meta.authors;
  static readonly defaultEnabled = meta.defaultEnabled;
  static readonly settings = meta.settings;
  static readonly requiredAPIs = [] as const;

  private active = false;
  private restoreXhr: (() => void) | null = null;
  private targets = new WeakMap<XMLHttpRequest, URL>();
  private seq = 0;
  private pending = new Map<string, meta.PendingRequest>();
  private listeners = new Set<() => void>();
  private alwaysAllow: string[] = [];
  private allowedUntil = new Map<string, number>();

  async start() {
    const stored = await this.api.storage.get<string[]>(ALWAYS_KEY, []);
    if (this.api.signal.aborted) return;
    this.alwaysAllow = Array.isArray(stored) ? stored : [];

    this.active = true;
    this.patchXhr();

    this.api.patchComponent<meta.TabBarProps>('StyledChannelTabBar', (Original) => (props) => {
      const channelId = props.channelId;
      const appId = props.tabs?.find((tab) => tab.autoClogProps?.appId)?.autoClogProps?.appId;
      if (!channelId?.startsWith('D') || !appId?.startsWith('A')) return <Original {...props} />;
      return (
        <>
          <Original {...props} />
          <this.Banner key="slick-app-home-gate" id={channelId} />
        </>
      );
    });

    this.injectStyles();
  }

  stop() {
    this.active = false;
    this.restoreXhr?.();
    this.restoreXhr = null;
    this.pending.clear();
    this.emit();
  }

  // here we override the 'open' and 'send' methods of the XMLHttpRequest prototype
  private patchXhr() {
    const plugin = this;
    const proto = XMLHttpRequest.prototype;
    const originalOpen = proto.open;
    const originalSend = proto.send;

    const open = function (this: XMLHttpRequest, ...args: unknown[]) {
      for (const key of MOCKED_PROPS) Reflect.deleteProperty(this, key);
      plugin.targets.delete(this);
      try {
        const url = new URL(String(args[1]), location.href);
        if (url.pathname === TARGET_PATH) plugin.targets.set(this, url);
      } catch {}
      return (originalOpen as (...a: unknown[]) => void).apply(this, args);
    } as XMLHttpRequest['open'];

    const send = function (this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) {
      const url = plugin.targets.get(this);
      if (!plugin.active || !url) return originalSend.call(this, body);

      const params = plugin.extractParams(body);
      const id = params.id;
      if (typeof id !== 'string' || !id || plugin.isAllowed(id)) return originalSend.call(this, body);

      const query = new URL(url.href);
      query.searchParams.set('_x_version_ts', Math.floor(Date.now() / 1000).toString());
      const method = query.pathname.replace(/^\/api\//, '') + query.search;

      plugin.log('Held app open event for', id);
      plugin.pending.set(id, { method, params, seq: ++plugin.seq });
      plugin.mockSuccess(this, url.href);
      plugin.emit();
    } as XMLHttpRequest['send'];

    proto.open = open;
    proto.send = send;
    this.restoreXhr = () => {
      if (proto.open === open) proto.open = originalOpen;
      if (proto.send === send) proto.send = originalSend;
    };
  }

  // a little helper function that helps us extract all the params from the request
  private extractParams(body: unknown): Record<string, string | Blob> {
    const params: Record<string, string | Blob> = {};
    const add = (key: string, value: string | Blob) => {
      if (key !== 'token') params[key] = value;
    };
    if (body instanceof FormData) body.forEach((value, key) => add(key, value));
    else if (body instanceof URLSearchParams) body.forEach((value, key) => add(key, value));
    else if (typeof body === 'string') new URLSearchParams(body).forEach((value, key) => add(key, value));
    return params;
  }

  // slack has a system that stops sending requests to an api if it failed too many attempts
  // if we would just block the request Slack would stop retrying
  // so we pretend it through with a fake response
  // we create the fake return type of the 'send' methode
  // and a fake response of the slack that just tells '{ "ok": true }'
  private mockSuccess(xhr: XMLHttpRequest, url: string) {
    const responseText = JSON.stringify({ ok: true });

    const values: Record<string, unknown> = {
      readyState: XMLHttpRequest.DONE,
      status: 200,
      statusText: 'OK',
      responseText,
      response: responseText,
      responseURL: url,
    };
    for (const key of MOCKED_PROPS) {
      Object.defineProperty(xhr, key, { configurable: true, get: () => values[key] });
    }
    setTimeout(() => {
      for (const type of ['readystatechange', 'load', 'loadend']) {
        xhr.dispatchEvent(new Event(type));
      }
    });
  }

  private isAllowed(id: string) {
    if (this.alwaysAllow.includes(id)) return true;
    const until = this.allowedUntil.get(id);
    if (until === undefined) return false;
    if (until > Date.now()) return true;
    this.allowedUntil.delete(id);
    return false;
  }

  private release(id: string) {
    const request = this.pending.get(id);
    if (!request) return;
    this.pending.delete(id);
    this.emit();
    this.api
      .userAPI(request.method, { ...request.params }, { signal: this.api.signal })
      .catch((err) => this.log('Could not send app open event', err));
  }

  private dismiss(id: string) {
    if (this.pending.delete(id)) this.emit();
  }

  private approveForAWhile(id: string) {
    this.allowedUntil.set(id, Date.now() + ALLOW_DURATION);
    this.release(id);
  }

  private approveAlways(id: string) {
    if (!this.alwaysAllow.includes(id)) {
      this.alwaysAllow = [...this.alwaysAllow, id];
      this.api.storage
        .set(ALWAYS_KEY, this.alwaysAllow)
        .then((ok) => ok || this.log('Could not save always-approved apps'))
        .catch((err) => this.log('Could not save always-approved apps', err));
    }
    this.release(id);
  }

  private emit() {
    for (const listener of this.listeners) listener();
  }

  private subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private Banner = ({ id }: { id: string }) => {
    const request = React.useSyncExternalStore(this.subscribe, () => this.pending.get(id));
    if (!request) return null;
    return <this.BannerContent key={request.seq} id={id} />;
  };

  private BannerContent = ({ id }: { id: string }) => {
    const [menuOpen, setMenuOpen] = React.useState(false);
    const splitRef = React.useRef<HTMLDivElement>(null);

    React.useEffect(() => {
      if (!menuOpen) return;
      const onMouseDown = (e: MouseEvent) => {
        if (!splitRef.current?.contains(e.target as Node)) setMenuOpen(false);
      };
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') setMenuOpen(false);
      };
      document.addEventListener('mousedown', onMouseDown, true);
      document.addEventListener('keydown', onKeyDown, true);
      return () => {
        document.removeEventListener('mousedown', onMouseDown, true);
        document.removeEventListener('keydown', onKeyDown, true);
      };
    }, [menuOpen]);

    const run = (action: (id: string) => void) => {
      setMenuOpen(false);
      action(id);
    };

    return (
      <div className="slick-app-home-gate" role="alert">
        <svg className="slick-app-home-gate__icon" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
          <path
            d="M10 2 3.5 4.6v4.7c0 4 2.7 7.4 6.5 8.7 3.8-1.3 6.5-4.7 6.5-8.7V4.6L10 2Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <path d="M10 6.5v4.2M10 13.2v.1" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>

        <div className="slick-app-home-gate__text">
          <div className="slick-app-home-gate__title">This app doesn't know you opened it</div>
          <div className="slick-app-home-gate__body">
            Slack normally tells an app the moment you open it by sending it an <code>app_home_opened</code> event.
            Slick is holding that event back.
          </div>
        </div>

        <div className="slick-app-home-gate__actions">
          <button
            type="button"
            className="slick-app-home-gate__btn slick-app-home-gate__btn--ghost"
            onClick={() => run((i) => this.dismiss(i))}
          >
            Dismiss
          </button>

          <div className="slick-app-home-gate__split" ref={splitRef}>
            <button
              type="button"
              className="slick-app-home-gate__btn slick-app-home-gate__btn--primary slick-app-home-gate__split-main"
              onClick={() => run((i) => this.release(i))}
            >
              Approve
            </button>
            <button
              type="button"
              className="slick-app-home-gate__btn slick-app-home-gate__btn--primary slick-app-home-gate__split-toggle"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label="More approval options"
              onClick={() => setMenuOpen((open) => !open)}
            >
              <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
                <path
                  d="m2.5 4.5 3.5 3.5 3.5-3.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>

            {menuOpen ? (
              <div className="slick-app-home-gate__menu" role="menu">
                <button
                  type="button"
                  className="slick-app-home-gate__menu-item"
                  role="menuitem"
                  onClick={() => run((i) => this.release(i))}
                >
                  <span>Approve once</span>
                  <small>Only for this time</small>
                </button>
                <button
                  type="button"
                  className="slick-app-home-gate__menu-item"
                  role="menuitem"
                  onClick={() => run((i) => this.approveForAWhile(i))}
                >
                  <span>Approve for 1 hour</span>
                  <small>Until the hour is up or Slack reloads</small>
                </button>
                <button
                  type="button"
                  className="slick-app-home-gate__menu-item"
                  role="menuitem"
                  onClick={() => run((i) => this.approveAlways(i))}
                >
                  <span>Always approve this app</span>
                  <small>Never hold it back again</small>
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    );
  };

  private injectStyles() {
    this.api.setStyle(`
      .slick-app-home-gate {
        position: relative;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 10px 14px;
        padding: 10px 20px;
        font-size: 13px;
        line-height: 1.4;
        background: rgba(242, 199, 68, 0.16);
        border-bottom: 1px solid rgba(var(--sk_foreground_low, 29, 28, 29), .13);
      }
      .slick-app-home-gate__icon { flex-shrink: 0; opacity: 0.75; }
      .slick-app-home-gate__text { flex: 1 1 260px; min-width: 0; }
      .slick-app-home-gate__title { font-weight: 700; }
      .slick-app-home-gate__body { opacity: 0.8; }
      .slick-app-home-gate__body code {
        padding: 1px 4px;
        border-radius: 4px;
        font-size: 12px;
        background: rgba(134, 134, 134, 0.16);
      }
      .slick-app-home-gate__actions {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-left: auto;
      }
      .slick-app-home-gate__btn {
        border: 1px solid rgba(134, 134, 134, 0.35);
        border-radius: 6px;
        padding: 6px 12px;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
        background: transparent;
        color: inherit;
      }
      .slick-app-home-gate__btn:hover { background: rgba(134, 134, 134, 0.14); }
      .slick-app-home-gate__btn--ghost { border-color: transparent; opacity: 0.8; }
      .slick-app-home-gate__btn--primary { background: #007a5a; border-color: #007a5a; color: white; }
      .slick-app-home-gate__btn--primary:hover { background: #006a4e; }
      .slick-app-home-gate__split { position: relative; display: inline-flex; }
      .slick-app-home-gate__split-main { border-top-right-radius: 0; border-bottom-right-radius: 0; }
      .slick-app-home-gate__split-toggle {
        display: inline-flex;
        align-items: center;
        padding: 6px 8px;
        border-top-left-radius: 0;
        border-bottom-left-radius: 0;
        border-left-color: rgba(255, 255, 255, 0.35);
      }
      .slick-app-home-gate__menu {
        position: absolute;
        top: calc(100% + 4px);
        right: 0;
        z-index: 1000;
        min-width: 250px;
        padding: 4px;
        border-radius: 8px;
        border: 1px solid rgba(134, 134, 134, 0.3);
        background: rgb(var(--sk_primary_background, 255, 255, 255));
        color: rgb(var(--sk_primary_foreground, 29, 28, 29));
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.25);
      }
      .slick-app-home-gate__menu-item {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 1px;
        width: 100%;
        padding: 7px 10px;
        border: 0;
        border-radius: 6px;
        background: transparent;
        color: inherit;
        font-size: 13px;
        text-align: left;
        cursor: pointer;
      }
      .slick-app-home-gate__menu-item:hover { background: rgba(134, 134, 134, 0.16); }
      .slick-app-home-gate__menu-item small { font-size: 11px; opacity: 0.65; }
    `);
  }
}
