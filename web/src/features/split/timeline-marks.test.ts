import { describe, expect, it } from "vitest";
import { MAX_MARKS, addMark, segmentsOf } from "./timeline-marks";

describe("addMark", () => {
	it("keeps the points sorted, to a tenth of a second", () => {
		const first = addMark([], 90.04, 300);
		expect(first).toEqual({ ok: true, marks: [90] });
		const second = addMark([90], 30.26, 300);
		expect(second).toEqual({ ok: true, marks: [30.3, 90] });
	});

	it("refuses a point near the ends or near another point", () => {
		expect(addMark([], 0.5, 300)).toEqual({ ok: false, reason: "outside" });
		expect(addMark([], 299.5, 300)).toEqual({ ok: false, reason: "outside" });
		expect(addMark([60], 60.6, 300)).toEqual({
			ok: false,
			reason: "tooClose",
		});
	});

	it("stops at the backend limit", () => {
		const full = Array.from({ length: MAX_MARKS }, (_, i) => i * 2 + 2);
		expect(addMark(full, 1000, 2000)).toEqual({
			ok: false,
			reason: "tooMany",
		});
	});
});

describe("segmentsOf", () => {
	it("splits the file at every point", () => {
		expect(segmentsOf([30, 90], 120)).toEqual([
			{ start: 0, end: 30 },
			{ start: 30, end: 90 },
			{ start: 90, end: 120 },
		]);
		expect(segmentsOf([], 120)).toEqual([{ start: 0, end: 120 }]);
	});
});
