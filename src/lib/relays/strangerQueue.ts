// One queue, app-wide, for lookups on relays strangers name that nobody is waiting on by name: quoted and reposted
// notes. A note can quote hundreds of others, each naming relays of its own; opened all at once they keep the browser
// from reaching the app's relays. What the reader opened (an article, a listing, a search) never waits here, but the
// relays it has open count, so quotes give way to it.

/** Lookups running at once. */
export const MAX_LOOKUPS = 6;
/** Relays open outside the app's own list while a queued lookup starts another. */
export const MAX_STRANGER_RELAYS = 16;

interface Job {
  urls: string[];
  start: () => void;
}

export interface QueueRelays {
  /** How many relays are open aside now, whoever asked for them. */
  open(): number;
  isOpen(url: string): boolean;
  /** Nobody in this queue uses `url` any more. */
  release(url: string): void;
}

export class StrangerQueue {
  private waiting: Job[] = [];
  private running = 0;
  /** url -> running lookups that use it */
  private users = new Map<string, number>();
  private relays: QueueRelays;
  private maxLookups: number;
  private maxRelays: number;

  constructor(relays: QueueRelays, maxLookups = MAX_LOOKUPS, maxRelays = MAX_STRANGER_RELAYS) {
    this.relays = relays;
    this.maxLookups = maxLookups;
    this.maxRelays = maxRelays;
  }

  /** Runs `task` (which asks `urls`) once there is room; null without running it when `signal` aborts first. */
  run<T>(urls: string[], signal: AbortSignal, task: () => Promise<T | null>): Promise<T | null> {
    if (!urls.length || signal.aborted) return Promise.resolve(null);
    return new Promise((resolve) => {
      const leave = () => {
        const at = this.waiting.indexOf(job);
        if (at >= 0) this.waiting.splice(at, 1);
        resolve(null);
      };
      const job: Job = {
        urls,
        start: () => {
          signal.removeEventListener('abort', leave);
          void Promise.resolve()
            .then(task)
            .catch(() => null)
            .then((found) => {
              this.finished(urls);
              resolve(found);
            });
        },
      };
      signal.addEventListener('abort', leave, { once: true });
      this.waiting.push(job);
      this.next();
    });
  }

  private next() {
    while (this.waiting.length && this.running < this.maxLookups) {
      const { urls, start } = this.waiting[0];
      // Those a running lookup is about to open count as open.
      const more = new Set([...this.users.keys(), ...urls].filter((u) => !this.relays.isOpen(u)))
        .size;
      // One may always run, whatever else is open: a queue nothing wakes would keep its quotes loading for good.
      if (this.running > 0 && this.relays.open() + more > this.maxRelays) return;
      this.waiting.shift();
      this.running++;
      for (const u of urls) this.users.set(u, (this.users.get(u) ?? 0) + 1);
      start();
    }
  }

  private finished(urls: string[]) {
    this.running--;
    for (const u of urls) {
      const left = (this.users.get(u) ?? 1) - 1;
      if (left > 0) this.users.set(u, left);
      else {
        this.users.delete(u);
        this.relays.release(u);
      }
    }
    this.next();
  }
}
