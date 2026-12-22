import { describe, expect, it } from 'vitest';
import { addBoard, BOARDS, boardVehicles, currentRound, isComplete, isUsable, type OpenRun, type Round } from '../src/boards.ts';
import { clockAt } from '../src/rules.ts';

const clock = (iso: string) => clockAt(Date.parse(`2026-12-${iso}:00Z`));
const at = clock('16T12:00');
const round = (over: Partial<Round> = {}): Round => ({ start: at.tick, date: '2026-12-16', next: 0, missed: 0, delays: {}, before: {}, cancelled: {}, ...over });
const run = (trainNumber: number, arrAt: number): OpenRun => ({ trainNumber, runDate: '2026-12-16', serviceCode: '4', serviceName: 'Regional', originName: 'A', destinationName: 'B', arrAt });

describe('a round over the station boards', () => {
	it('starts every 10 min, goes on until it is complete, and is dropped when it takes too long', () => {
		expect(currentRound(null, at)).toEqual(round());
		const open = round({ next: 4 });
		expect(currentRound(open, clock('16T12:14'))).toBe(open);
		expect(currentRound(open, clock('16T12:15'))).toMatchObject({ next: 0, start: at.tick + 15 });
		const done = round({ next: BOARDS.length });
		expect(currentRound(done, clock('16T12:09'))).toBeNull();
		expect(currentRound(done, clock('16T12:10'))).toMatchObject({ next: 0, start: at.tick + 10 });
	});

	it('asks for the calendar date, also in the small hours', () => {
		expect(currentRound(null, clock('17T01:00'))!.date).toBe('2026-12-17');
	});

	it('remembers the evening until the small hours are over', () => {
		const evening = round({ next: BOARDS.length, start: clock('16T23:50').tick, delays: { 1: 60 } });
		const night = currentRound(evening, clock('17T00:00'))!;
		expect(night).toMatchObject({ date: '2026-12-17', delays: {}, before: { 1: 60 } });
		expect(boardVehicles([run(1, night.start + 9), run(2, night.start + 9)], addBoard(night, [{ trainNumber: 2, delay: 0, cancelled: false, smallHours: true }], true), night.start).map((v) => v.delay)).toEqual([60, 0]);
		const later = currentRound({ ...night, next: BOARDS.length, delays: { 3: 0 } }, clock('17T00:10'))!;
		expect(later.before).toEqual({ 1: 60 });
		expect(currentRound({ ...later, next: BOARDS.length }, clock('17T04:00'))!.before).toEqual({});
		expect(currentRound({ ...evening, date: '2026-12-15' }, clock('17T00:00'))!.before).toEqual({});
	});

	it('keeps the latest delay, of the run that is under way', () => {
		const entry = (delay: number, smallHours = false) => ({ trainNumber: 1, delay, cancelled: false, smallHours });
		let r = addBoard(round(), [entry(60)], false);
		r = addBoard(r, [entry(900, true), entry(120)], false);
		expect(r).toMatchObject({ next: 2, missed: 0, delays: { 1: 120 } });
		expect(addBoard(round(), [entry(900, true), entry(120)], true).delays).toEqual({ 1: 900 });
	});

	it('survives two missing boards, not three', () => {
		let r = round({ next: BOARDS.length - 3 });
		r = addBoard(addBoard(r, null, false), null, false);
		expect([isComplete(r), isUsable(r)]).toEqual([false, true]);
		r = addBoard(r, null, false);
		expect([isComplete(r), isUsable(r)]).toEqual([true, false]);
	});
});

it('takes a run for running until its arrival, delay included, if CP has a delay for it', () => {
	const runs = [run(1, 100), run(2, 100), run(3, 100), run(4, 130)];
	expect(boardVehicles(runs, round({ delays: { 1: 600, 2: 540, 4: 0 } }), 109).map((v) => [v.trainNumber, v.status, v.delay])).toEqual([[1, 'IN_TRANSIT', 600], [4, 'IN_TRANSIT', 0]]);
});

it('takes a run for cancelled when it is suppressed at every station, not just at some', () => {
	const entry = (trainNumber: number, cancelled: boolean) => ({ trainNumber, delay: null, cancelled, smallHours: false });
	const boards = [[entry(1, true), entry(2, true), entry(3, false)], [entry(1, true), entry(2, false), entry(3, true)]];
	const r = boards.reduce((r, b) => addBoard(r, b, false), round());
	expect(boardVehicles([run(1, 100), run(2, 100), run(3, 100)], r, 50).map((v) => [v.trainNumber, v.status])).toEqual([[1, 'CANCELLED']]);
});
