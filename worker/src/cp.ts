/** CP gateway client. Ported from joaodcp/cp-rt-worker. Everything CP sends is untrusted. */
import type { StationRecord } from '@cp/shared';
import type { Env } from './env.ts';

/** The static facts about a train that the realtime call does not repeat. */
export interface TrainInfo {
	trainNumber: number;
	serviceCode: string;
	serviceName: string;
	originCode: string;
	originName: string;
	destinationCode: string;
	destinationName: string;
}

export interface TrainSource {
	trains(): Promise<TrainInfo[]>;
	stations(): Promise<StationRecord[]>;
	/** keyed by train number; entries are raw and may be malformed or missing */
	details(trainNumbers: readonly number[]): Promise<Record<string, unknown>>;
}

/** The message is safe to log: never keys, headers, bodies or the runtime's own error text. */
export class UpstreamError extends Error {
	readonly status: number | null;
	constructor(what: string, reason: string, status: number | null = null) {
		super(`CP ${what}: ${reason}`);
		this.name = 'UpstreamError';
		this.status = status;
	}
}

/** At most three calls per tick, so a tick always ends before the next one starts. */
const TIMEOUT_MS = 15_000;
const DEFAULT_BASE_URL = 'https://api-gateway.cp.pt';

const SECRETS = [
	'TRAVEL_API_KEY',
	'TRAVEL_CONNECT_ID',
	'TRAVEL_CONNECT_SECRET',
	'REALTIME_API_KEY',
	'REALTIME_CONNECT_ID',
	'REALTIME_CONNECT_SECRET',
	'USER_AGENT',
] as const;

export function cpSource(env: Env, fetcher: typeof fetch = fetch): TrainSource {
	const missing = SECRETS.filter((k) => !env[k]);
	if (missing.length) throw new UpstreamError('config', `missing ${missing.join(', ')}`);
	const base = env.CP_BASE_URL || DEFAULT_BASE_URL;
	const headers = (api: 'TRAVEL' | 'REALTIME'): Record<string, string> => ({
		'x-api-key': env[`${api}_API_KEY`]!,
		'x-cp-connect-id': env[`${api}_CONNECT_ID`]!,
		'x-cp-connect-secret': env[`${api}_CONNECT_SECRET`]!,
		'User-Agent': env.USER_AGENT!,
	});

	async function call(what: string, path: string, init: RequestInit): Promise<unknown> {
		let res: Response;
		try {
			// A followed redirect would hand the key headers to another host.
			res = await fetcher(base + path, { ...init, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
		} catch (e) {
			throw new UpstreamError(what, isTimeout(e) ? 'timeout' : 'network error');
		}
		if (!res.ok) {
			await res.body?.cancel();
			throw new UpstreamError(what, `HTTP ${res.status}`, res.status);
		}
		try {
			return await res.json();
		} catch (e) {
			throw new UpstreamError(what, isTimeout(e) ? 'timeout' : 'invalid JSON');
		}
	}

	return {
		async trains() {
			const list = parseTrains(await call('trains', '/cp/services/travel-api/trains', { headers: headers('TRAVEL') }));
			if (!list.length) throw new UpstreamError('trains', 'no usable entries');
			return list;
		},
		async stations() {
			const list = parseStations(await call('stations', '/cp/services/travel-api/stations', { headers: headers('TRAVEL') }));
			if (!list.length) throw new UpstreamError('stations', 'no usable entries');
			return list;
		},
		async details(trainNumbers) {
			const raw = await call('details', '/cp/services/realtime-api/trains/details', {
				method: 'POST',
				headers: { ...headers('REALTIME'), 'Content-Type': 'application/json' },
				body: JSON.stringify(trainNumbers),
			});
			if (!isObject(raw)) throw new UpstreamError('details', 'unexpected payload');
			return raw;
		},
	};
}

const isTimeout = (e: unknown) => e instanceof Error && e.name === 'TimeoutError';

export function isObject(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Trimmed, length-limited text; '' when it is not text. */
export function text(v: unknown, max = 100): string {
	return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

/** Duplicated numbers keep their first entry. */
export function parseTrains(raw: unknown): TrainInfo[] {
	const out = new Map<number, TrainInfo>();
	for (const t of Array.isArray(raw) ? raw : []) {
		if (!isObject(t)) continue;
		const trainNumber = Number(t.trainNumber);
		if (!Number.isInteger(trainNumber) || trainNumber <= 0 || trainNumber > 9_999_999 || out.has(trainNumber)) continue;
		const [service, origin, destination] = [t.trainService, t.trainOrigin, t.trainDestination].map((e) => (isObject(e) ? e : {}));
		out.set(trainNumber, {
			trainNumber,
			serviceCode: text(service!.code, 20),
			serviceName: text(service!.designation),
			originCode: text(origin!.code, 20),
			originName: text(origin!.designation),
			destinationCode: text(destination!.code, 20),
			destinationName: text(destination!.designation),
		});
	}
	return [...out.values()];
}

export function parseStations(raw: unknown): StationRecord[] {
	const out = new Map<string, StationRecord>();
	for (const s of Array.isArray(raw) ? raw : []) {
		if (!isObject(s)) continue;
		const code = text(s.code, 20);
		const name = text(s.designation);
		const lat = parseFloat(String(s.latitude));
		const lon = parseFloat(String(s.longitude));
		if (!code || !name || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) continue;
		const railways = Array.isArray(s.railways) ? s.railways.map((r) => text(String(r), 20)).filter(Boolean) : [];
		out.set(code, { code, name, lat, lon, railways });
	}
	return [...out.values()];
}
