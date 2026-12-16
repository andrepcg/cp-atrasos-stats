/** A hand-driven CP: set the answers, count the calls. */
import type { CpStop } from '@cp/shared';
import { UpstreamError, type TrainInfo, type TrainSource } from '../src/cp.ts';

export const info = (trainNumber: number, over: Partial<TrainInfo> = {}): TrainInfo => ({
	trainNumber,
	serviceCode: 'IC',
	serviceName: 'Intercidades',
	originCode: 'A',
	originName: 'Alfa',
	destinationCode: 'C',
	destinationName: 'Charlie',
	...over,
});

export interface AnswerOptions {
	run?: string;
	status?: string;
	delay?: number | null;
	/** [arrDelay at B, arrDelay at C] */
	arr?: [number | null, number | null];
	start?: string;
	stops?: Record<string, CpStop> | null;
}

/** A train A → B → C. */
export function answer({ run = '2026-12-16', status = 'IN_TRANSIT', delay = 0, arr = [null, null], start = '11:30', stops }: AnswerOptions = {}) {
	return {
		status: { runDate: run, status, delay, lastStation: 'A', hasDisruptions: false, units: ['u1'], occupancy: null },
		stops: stops !== undefined ? stops : {
			C: { arrival: '13:00:00', departure: null, arrDelay: arr[1], depDelay: null },
			A: { arrival: start, departure: start, arrDelay: null, depDelay: null },
			B: { arrival: '12:10', departure: '12:11', arrDelay: arr[0], depDelay: null },
		},
		platforms: { A: '1', B: 2 },
	};
}

export class FakeCp implements TrainSource {
	list: TrainInfo[] = [];
	answers: Record<string, unknown> = {};
	fail: { trains?: number; stations?: number; details?: number } = {};
	asked: number[][] = [];
	calls = { trains: 0, stations: 0 };

	async trains() {
		this.calls.trains++;
		if (this.fail.trains) throw new UpstreamError('trains', `HTTP ${this.fail.trains}`, this.fail.trains);
		return this.list;
	}
	async stations() {
		this.calls.stations++;
		if (this.fail.stations) throw new UpstreamError('stations', `HTTP ${this.fail.stations}`, this.fail.stations);
		return [{ code: 'A', name: 'Alfa', lat: 41, lon: -8, railways: ['1'] }];
	}
	async details(numbers: readonly number[]) {
		this.asked.push([...numbers]);
		if (this.fail.details) throw new UpstreamError('details', `HTTP ${this.fail.details}`, this.fail.details);
		return Object.fromEntries(numbers.filter((n) => n in this.answers).map((n) => [n, this.answers[n]]));
	}
}
