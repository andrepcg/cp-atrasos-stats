/** GET JSON from an upstream, with errors that are safe to log. */

export const USER_AGENT = 'train-delay-stats/1.0';
const TIMEOUT_MS = 8_000;

/** The message never holds keys, headers, bodies or the runtime's own error text. */
export class UpstreamError extends Error {
	readonly status: number | null;
	/** minutes, from Retry-After */
	readonly retryAfter: number;
	constructor(what: string, reason: string, status: number | null = null, retryAfter = 0) {
		super(`${what}: ${reason}`);
		this.name = 'UpstreamError';
		this.status = status;
		this.retryAfter = retryAfter;
	}
	/** The upstream said no, as opposed to being broken. */
	get refused(): boolean {
		return this.status === 401 || this.status === 403 || this.status === 429;
	}
}

const isTimeout = (e: unknown) => e instanceof Error && e.name === 'TimeoutError';

async function body(what: string, read: () => Promise<unknown>): Promise<unknown> {
	try {
		return await read();
	} catch (e) {
		throw new UpstreamError(what, isTimeout(e) ? 'timeout' : 'invalid JSON');
	}
}

/**
 * `explain` may turn an error response into a value by reading its body; undefined means it is
 * an error after all.
 */
export async function getJson(
	fetcher: typeof fetch,
	what: string,
	url: string,
	headers: Record<string, string> = {},
	explain?: (status: number, body: unknown) => unknown,
	seen?: (headers: Headers) => void,
): Promise<unknown> {
	let res: Response;
	try {
		// A followed redirect would hand the key headers to another host.
		res = await fetcher(url, {
			headers: { ...headers, 'User-Agent': USER_AGENT, Accept: 'application/json' },
			redirect: 'manual',
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
	} catch (e) {
		throw new UpstreamError(what, isTimeout(e) ? 'timeout' : 'network error');
	}
	seen?.(res.headers);
	if (res.ok) return body(what, () => res.json());
	if (explain) {
		const value = explain(res.status, await res.json().catch(() => null));
		if (value !== undefined) return value;
	} else await res.body?.cancel();
	const wait = res.headers.get('Retry-After') ?? '';
	throw new UpstreamError(what, `HTTP ${res.status}`, res.status, /^\d{1,6}$/.test(wait) ? Math.ceil(Number(wait) / 60) : 0);
}

// ---------------------------------------------------------------- reading untrusted values

export function isObject(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Trimmed, length-limited text; '' when it is not text. Never starts like a spreadsheet formula: it ends up in public CSV files. */
export function text(v: unknown, max = 100): string {
	return typeof v === 'string' ? v.replace(/^[\s=+\-@]+/, '').trim().slice(0, max) : '';
}

export function trainNumberOf(v: unknown): number | null {
	const n = typeof v === 'number' ? v : NaN;
	return Number.isInteger(n) && n > 0 && n <= 9_999_999 ? n : null;
}

export function integerOf(v: unknown): number | null {
	return typeof v === 'number' && Math.abs(v) < 1e6 ? Math.round(v) : null;
}

/** New status values must get through, anything that is not shaped like one must not. */
export function statusOf(v: unknown): string | null {
	return typeof v === 'string' && /^[A-Z][A-Z_]{0,39}$/.test(v) ? v : null;
}

export function entity(v: unknown): { code: string; name: string } {
	return isObject(v) ? { code: text(v.code, 20), name: text(v.designation) } : { code: '', name: '' };
}
