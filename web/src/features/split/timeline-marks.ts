/**
 * Cut points of "cắt theo mốc thời gian": kept sorted, each at least
 * `MIN_GAP_S` from the start, the end and the other points, the same rule
 * the backend applies (`core_split::timeline_cut_times`), so no segment
 * comes out nearly empty.
 */

/** Shortest segment a cut point may leave on either side. */
export const MIN_GAP_S = 1;
/** The backend refuses more cut points than this. */
export const MAX_MARKS = 200;

/** Points are kept to a tenth of a second. */
function roundTenth(seconds: number): number {
	return Math.round(seconds * 10) / 10;
}

export type AddMarkResult =
	| { ok: true; marks: number[] }
	| { ok: false; reason: "outside" | "tooClose" | "tooMany" };

/** `marks` with `time` added, or why it cannot be. */
export function addMark(
	marks: readonly number[],
	time: number,
	durationS: number,
): AddMarkResult {
	const point = roundTenth(time);
	if (marks.length >= MAX_MARKS) return { ok: false, reason: "tooMany" };
	if (
		!Number.isFinite(point) ||
		point < MIN_GAP_S ||
		(durationS > 0 && durationS - point < MIN_GAP_S)
	) {
		return { ok: false, reason: "outside" };
	}
	if (marks.some((mark) => Math.abs(mark - point) < MIN_GAP_S)) {
		return { ok: false, reason: "tooClose" };
	}
	return { ok: true, marks: [...marks, point].sort((a, b) => a - b) };
}

export interface TimelineSegment {
	start: number;
	end: number;
}

/** The pieces the cut points make of a file `durationS` long. */
export function segmentsOf(
	marks: readonly number[],
	durationS: number,
): TimelineSegment[] {
	const edges = [0, ...marks, durationS];
	return edges
		.slice(1)
		.map((end, index) => ({ start: edges[index] ?? 0, end }));
}
