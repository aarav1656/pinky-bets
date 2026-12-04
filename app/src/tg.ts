// Telegram Mini App bridge. Every call feature-detects: in a normal browser it is all inert.
interface TgWebApp {
  initData: string;
  initDataUnsafe: { start_param?: string; chat?: { id: number }; user?: { id: number; username?: string } };
  isVersionAtLeast?(v: string): boolean;
  ready(): void;
  expand(): void;
  openLink?(url: string): void;
  HapticFeedback?: { impactOccurred(s: string): void; notificationOccurred(s: string): void };
  CloudStorage?: {
    getItem(k: string, cb: (err: unknown, v?: string) => void): void;
    setItem(k: string, v: string, cb?: (err: unknown, ok?: boolean) => void): void;
    removeItem(k: string, cb?: (err: unknown, ok?: boolean) => void): void;
  };
  setHeaderColor?(c: string): void;
  setBackgroundColor?(c: string): void;
}
const w = (): TgWebApp | null => ((window as unknown as { Telegram?: { WebApp?: TgWebApp } }).Telegram?.WebApp ?? null);

export const tg = {
  /** True only inside a real Telegram client (signed initData present). */
  get inside(): boolean { return !!w()?.initData; },
  get initData(): string { return w()?.initData ?? ""; },
  get chatId(): string | null {
    const id = w()?.initDataUnsafe?.chat?.id;
    return id === undefined ? null : String(id);
  },
  get startParam(): string | null {
    const p = w()?.initDataUnsafe?.start_param;
    if (p) return p;
    const q = new URLSearchParams(location.search);
    return q.get("startapp") || q.get("tgWebAppStartParam");
  },
  boot() {
    const a = w();
    if (!a || !a.initData) return; // a plain browser loads the same script but is not a Mini App
    a.ready();
    a.expand();
    if (a.isVersionAtLeast?.("6.1")) { a.setHeaderColor?.("#1D1B17"); a.setBackgroundColor?.("#E7DDC3"); }
  },
  haptic(kind: "light" | "success" | "error") {
    const h = w()?.HapticFeedback;
    if (!h) return;
    if (kind === "light") h.impactOccurred("light");
    else h.notificationOccurred(kind);
  },
  openLink(url: string) {
    const a = w();
    if (a?.openLink && a.initData) a.openLink(url);
    else window.open(url, "_blank", "noopener");
  },
  cloudGet(key: string): Promise<string | null> {
    const cs = w()?.CloudStorage;
    if (!cs || !w()?.initData) return Promise.resolve(null);
    return new Promise((res) => cs.getItem(key, (err, v) => res(err || !v ? null : v)));
  },
  cloudSet(key: string, val: string): Promise<boolean> {
    const cs = w()?.CloudStorage;
    if (!cs || !w()?.initData) return Promise.resolve(false);
    return new Promise((res) => cs.setItem(key, val, (err, ok) => res(!err && !!ok)));
  },
  cloudRemove(key: string): Promise<boolean> {
    const cs = w()?.CloudStorage;
    if (!cs || !w()?.initData) return Promise.resolve(false);
    return new Promise((res) => cs.removeItem(key, (err, ok) => res(!err && !!ok)));
  },
};
