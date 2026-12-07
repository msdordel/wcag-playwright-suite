import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';

/**
 * A minimal W3C WebDriver client for Apple's safaridriver, used by the iOS Simulator tests
 * (tests/ios-simulator). Playwright cannot drive Safari on iOS; safaridriver can, with the
 * capability safari:useSimulator. Only the handful of commands the tests need are here.
 *
 * Needs macOS with Xcode (for the Simulator and an iOS runtime) and, once per machine,
 * `sudo safaridriver --enable`.
 */

export interface Simulator {
  udid: string;
  name: string;
  runtime: string;
}

interface SimctlDevice {
  udid: string;
  name: string;
  state: string;
  isAvailable: boolean;
}

function simctl(...args: string[]): string {
  try {
    return execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    const err = e as { code?: string; stderr?: string };
    if (err.code === 'ENOENT' || /unable to find utility "simctl"/.test(err.stderr ?? '')) {
      throw new Error('The iOS Simulator needs Xcode. Install Xcode from the App Store, open it once, then run: sudo xcode-select -s /Applications/Xcode.app');
    }
    throw new Error(`xcrun simctl ${args.join(' ')} failed: ${err.stderr ?? e}`);
  }
}

/** iOS version from a runtime id such as com.apple.CoreSimulator.SimRuntime.iOS-18-2, for sorting. */
const iosVersion = (runtime: string) =>
  (runtime.match(/iOS-(\d+)-(\d+)/)?.slice(1).map(Number) ?? [0, 0]).reduce((major, minor) => major * 100 + minor);

/**
 * The simulator to test on: IOS_DEVICE (a device name such as "iPhone 16", or a UDID) if set,
 * else the first available iPhone on the newest installed iOS runtime.
 */
export function pickSimulator(wanted = process.env.IOS_DEVICE): Simulator {
  const { devices } = JSON.parse(simctl('list', 'devices', 'available', '--json')) as { devices: Record<string, SimctlDevice[]> };
  const all = Object.entries(devices)
    .filter(([runtime]) => /SimRuntime\.iOS-/.test(runtime))
    .sort(([a], [b]) => iosVersion(b) - iosVersion(a))
    .flatMap(([runtime, list]) => list.filter((d) => d.isAvailable).map((d) => ({ ...d, runtime })));
  const match = wanted
    ? all.find((d) => d.udid === wanted || d.name === wanted)
    : all.find((d) => d.name.startsWith('iPhone'));
  if (!match) {
    const names = [...new Set(all.map((d) => d.name))].join(', ') || 'none';
    throw new Error(wanted ? `No available simulator named "${wanted}". Available: ${names}` : `No iPhone simulator installed. Add an iOS runtime in Xcode > Settings > Components. Available: ${names}`);
  }
  return { udid: match.udid, name: match.name, runtime: match.runtime.replace(/.*SimRuntime\./, '') };
}

/**
 * Boots the simulator (if needed), waits until it has finished booting, then opens Safari once.
 * On a fresh simulator Safari's first launch is slow enough to time out safaridriver's session
 * request, so it is warmed up here, outside that timeout.
 */
export function bootSimulator(sim: Simulator) {
  simctl('bootstatus', sim.udid, '-b');
  simctl('launch', sim.udid, 'com.apple.mobilesafari');
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer().listen(0, () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

export class WebDriverError extends Error {}

const DRIVER_START_TIMEOUT = 90_000;
const SESSION_ATTEMPTS = 3;
const DRIVER_ATTEMPTS = 5;

export class SafariSession {
  private constructor(
    private driver: ChildProcess,
    private base: string,
  ) {}

  /** Starts safaridriver and opens Safari on the simulator. */
  static async start(sim: Simulator): Promise<SafariSession> {
    const { driver, root } = await launchDriver();

    // Connecting to Safari on a simulator that has just booted can time out; later attempts succeed.
    let created: { sessionId: string } | undefined;
    for (let attempt = 1; !created; attempt++) {
      try {
        created = await command<{ sessionId: string }>('POST', `${root}/session`, {
          capabilities: {
            alwaysMatch: {
              browserName: 'safari',
              platformName: 'iOS',
              'safari:useSimulator': true,
              'safari:deviceUDID': sim.udid,
            },
          },
        });
      } catch (e) {
        if (attempt >= SESSION_ATTEMPTS || !/session not created/.test(String(e))) {
          await stopDriver(driver);
          throw e;
        }
      }
    }
    const session = new SafariSession(driver, `${root}/session/${created.sessionId}`);
    // Page loads on a cold simulator and axe on a large page can be slow.
    await session.send('POST', '/timeouts', { pageLoad: 60_000, script: 60_000 });
    return session;
  }

  private send<T>(method: string, path: string, body?: unknown) {
    return command<T>(method, `${this.base}${path}`, body);
  }

  /** Navigates and waits for the load event and web fonts, like gotoStable. */
  async goto(url: string) {
    await this.send('POST', '/url', { url });
    await this.executeAsync<void>('document.fonts.ready.then(() => done())');
  }

  /**
   * Runs a self-contained function in the page and returns its result.
   * The function is sent as source text, so it must not use anything from module scope.
   */
  async run<A extends unknown[], R>(fn: (...args: A) => R, ...args: A): Promise<Awaited<R>> {
    return this.send<Awaited<R>>('POST', '/execute/sync', { script: `return (${fn.toString()}).apply(null, arguments);`, args });
  }

  /** Runs script text in the page; it must call done(result) when finished. */
  async executeAsync<R>(body: string, ...args: unknown[]): Promise<R> {
    return this.send('POST', '/execute/async', {
      script: `const done = arguments[arguments.length - 1]; const args = [...arguments].slice(0, -1); ${body}`,
      args,
    });
  }

  async screenshot(): Promise<Buffer> {
    return Buffer.from(await this.send<string>('GET', '/screenshot'), 'base64');
  }

  /** Ends the session and waits for safaridriver to exit, so the next worker can start its own. */
  async close() {
    await this.send('DELETE', '').catch(() => {});
    await stopDriver(this.driver);
  }
}

/**
 * Starts safaridriver and waits until it listens. Only one safaridriver can run at a time: if the
 * previous worker's copy is still shutting down, the new one exits at once, so that is retried.
 */
async function launchDriver(): Promise<{ driver: ChildProcess; root: string }> {
  for (let attempt = 1; ; attempt++) {
    const port = await freePort();
    const driver = spawn('safaridriver', ['--port', String(port)], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    driver.stderr?.on('data', (d) => (stderr += d));
    const root = `http://127.0.0.1:${port}`;

    // safaridriver can take tens of seconds to listen the first time it runs on a machine.
    const started = Date.now();
    for (;;) {
      try {
        if ((await fetch(`${root}/status`)).ok) return { driver, root };
      } catch {
        if (driver.exitCode !== null) break;
        if (Date.now() - started > DRIVER_START_TIMEOUT) {
          await stopDriver(driver);
          throw new WebDriverError(`safaridriver was not listening after ${DRIVER_START_TIMEOUT / 1000}s${stderr ? `: ${stderr.trim()}` : ''}`);
        }
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    if (attempt >= DRIVER_ATTEMPTS) {
      throw new WebDriverError(`safaridriver exited ${attempt} times${stderr ? `: ${stderr.trim()}` : ''}. If it never starts, run once: sudo safaridriver --enable`);
    }
    await new Promise((r) => setTimeout(r, 3_000));
  }
}

/** Stops safaridriver and waits (up to 10s) until it has exited. */
async function stopDriver(driver: ChildProcess) {
  if (driver.exitCode !== null || driver.signalCode !== null) return;
  const exited = new Promise((r) => driver.once('exit', r));
  driver.kill();
  await Promise.race([exited, new Promise((r) => setTimeout(r, 10_000))]);
}

async function command<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { value?: unknown };
  const value = json.value as { error?: string; message?: string } | undefined;
  if (!res.ok || (value && typeof value === 'object' && 'error' in value && value.error)) {
    throw new WebDriverError(`${method} ${new URL(url).pathname}: ${value?.error ?? res.status} ${value?.message ?? ''}`.trim());
  }
  return json.value as T;
}
