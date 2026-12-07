import { IconMapPinPlus, IconPlus, IconX } from "@tabler/icons-react";
import { useState } from "react";
import { MediaPlayer, type MediaSeek } from "../../components/media-player";
import { Button } from "../../components/ui/button";
import { FormField } from "../../components/ui/form-field";
import { IconButton } from "../../components/ui/icon-button";
import { Input } from "../../components/ui/input";
import {
	type AddMarkResult,
	addMark,
	segmentsOf,
} from "../../features/split/timeline-marks";
import { useT } from "../../i18n/i18n-context";
import type { MessageKey } from "../../i18n/message-types";
import {
	formatDuration,
	formatTimecode,
	parseTimecode,
} from "../../lib/format";

/** Why a cut point was not added. */
type Problem =
	| "split.timeline.invalid"
	| "split.timeline.outside"
	| "split.timeline.tooClose"
	| "split.timeline.tooMany";

const REFUSAL = {
	outside: "split.timeline.outside",
	tooClose: "split.timeline.tooClose",
	tooMany: "split.timeline.tooMany",
} as const satisfies Record<
	Extract<AddMarkResult, { ok: false }>["reason"],
	Problem & MessageKey
>;

export interface SplitTimelineProps {
	/** The uploaded file, played from the server. */
	fileId: string;
	durationS: number;
	video: boolean;
	marks: number[];
	onMarksChange: (marks: number[]) => void;
	disabled: boolean;
}

/**
 * Cut points on a time bar: play the file, click the bar (or use the
 * arrow keys) to move there, then add a point; or type one. The pieces
 * the points make are listed under the bar.
 */
export function SplitTimeline({
	fileId,
	durationS,
	video,
	marks,
	onMarksChange,
	disabled,
}: SplitTimelineProps) {
	const t = useT();
	const [cursor, setCursor] = useState(0);
	const [seek, setSeek] = useState<MediaSeek | null>(null);
	const [typed, setTyped] = useState("");
	const [problem, setProblem] = useState<Problem | null>(null);
	const hasDuration = durationS > 0;
	const percent = (time: number): string =>
		`${hasDuration ? Math.min(100, (time / durationS) * 100) : 0}%`;
	const segments = segmentsOf(marks, durationS);

	function add(time: number): boolean {
		const result = addMark(marks, time, durationS);
		if (!result.ok) {
			setProblem(REFUSAL[result.reason]);
			return false;
		}
		setProblem(null);
		onMarksChange(result.marks);
		return true;
	}

	function addTyped(): void {
		const time = parseTimecode(typed);
		if (time === null) {
			setProblem("split.timeline.invalid");
			return;
		}
		if (add(time)) setTyped("");
	}

	function moveTo(time: number): void {
		setCursor(time);
		setSeek({ time });
	}

	return (
		<div className="grid gap-3" data-id="split-timeline">
			<p className="m-0 text-muted text-sm">{t("split.timeline.hint")}</p>
			<MediaPlayer
				fileId={fileId}
				video={video}
				durationS={durationS}
				seek={seek}
				onTimeUpdate={setCursor}
				data-id="split-timeline-player"
			/>

			{hasDuration ? (
				<div className="grid gap-1">
					<div className="relative h-12 overflow-hidden rounded-md border border-border-subtle bg-surface-subtle">
						{segments.map((segment, index) => (
							<div
								key={segment.start}
								aria-hidden="true"
								className={
									index % 2 === 0
										? "absolute inset-y-0 bg-primary/10"
										: "absolute inset-y-0 bg-primary/20"
								}
								style={{
									left: percent(segment.start),
									width: percent(segment.end - segment.start),
								}}
							/>
						))}
						{marks.map((mark) => (
							<div
								key={mark}
								aria-hidden="true"
								className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-primary"
								style={{ left: percent(mark) }}
							/>
						))}
						<div
							aria-hidden="true"
							className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-fg"
							style={{ left: percent(cursor) }}
						/>
						<input
							type="range"
							aria-label={t("split.timeline.bar")}
							aria-valuetext={formatTimecode(cursor)}
							data-id="split-timeline-bar"
							min={0}
							max={durationS}
							step={0.1}
							value={Math.min(cursor, durationS)}
							disabled={disabled}
							onChange={(event) => moveTo(Number(event.target.value))}
							onKeyDown={(event) => {
								if (event.key === "Enter") {
									event.preventDefault();
									add(cursor);
								}
							}}
							className="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-default"
						/>
					</div>
					<div className="flex justify-between font-mono text-muted text-xs tabular-nums">
						<span>0:00</span>
						<span>{formatTimecode(durationS)}</span>
					</div>
				</div>
			) : null}

			<div className="flex flex-wrap items-end gap-3">
				{hasDuration ? (
					<Button
						data-id="split-timeline-add-cursor"
						disabled={disabled}
						leadingIcon={<IconMapPinPlus size={18} aria-hidden="true" />}
						onClick={() => add(cursor)}
					>
						{t("split.timeline.addAtCursor", { time: formatTimecode(cursor) })}
					</Button>
				) : null}
				<form
					className="flex items-end gap-2"
					onSubmit={(event) => {
						event.preventDefault();
						addTyped();
					}}
				>
					<FormField
						label={t("split.timeline.typed")}
						className="w-32"
						data-id="split-timeline-typed"
					>
						<Input
							value={typed}
							inputMode="decimal"
							placeholder={t("split.timeline.typedPlaceholder")}
							disabled={disabled}
							onChange={(event) => setTyped(event.target.value)}
						/>
					</FormField>
					<Button
						type="submit"
						data-id="split-timeline-add-typed"
						disabled={disabled || typed.trim() === ""}
						leadingIcon={<IconPlus size={18} aria-hidden="true" />}
					>
						{t("split.timeline.add")}
					</Button>
				</form>
			</div>
			{problem ? (
				<p role="alert" className="m-0 text-error text-sm">
					{t(problem)}
				</p>
			) : null}

			{marks.length === 0 ? (
				<p className="m-0 text-muted text-sm" data-id="split-timeline-empty">
					{t("split.timeline.empty")}
				</p>
			) : (
				<div className="grid gap-2" data-id="split-timeline-marks">
					<div className="flex flex-wrap items-center gap-2">
						{marks.map((mark) => (
							<span
								key={mark}
								className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface-subtle py-0.5 pr-0.5 pl-2.5 font-mono text-sm tabular-nums"
							>
								<button
									type="button"
									className="cursor-pointer bg-transparent text-fg"
									title={t("split.timeline.mark", {
										time: formatTimecode(mark),
									})}
									onClick={() => moveTo(mark)}
								>
									{formatTimecode(mark)}
								</button>
								<IconButton
									size="sm"
									label={t("split.timeline.removeMark", {
										time: formatTimecode(mark),
									})}
									disabled={disabled}
									icon={<IconX size={14} aria-hidden="true" />}
									onClick={() =>
										onMarksChange(marks.filter((other) => other !== mark))
									}
								/>
							</span>
						))}
						<Button
							size="sm"
							variant="ghost"
							data-id="split-timeline-clear"
							disabled={disabled}
							onClick={() => onMarksChange([])}
						>
							{t("split.timeline.clear")}
						</Button>
					</div>
					<p className="m-0 font-semibold text-sm">
						{t("split.timeline.segments", { count: segments.length })}
					</p>
					<ol className="m-0 grid max-h-55 list-none gap-1 overflow-y-auto p-0 font-mono text-muted text-sm tabular-nums">
						{segments.map((segment, index) => (
							<li key={segment.start}>
								{t("split.timeline.segment", {
									index: index + 1,
									start: formatTimecode(segment.start),
									end: hasDuration ? formatTimecode(segment.end) : "—",
									length: hasDuration
										? formatDuration(segment.end - segment.start)
										: "—",
								})}
							</li>
						))}
					</ol>
				</div>
			)}
		</div>
	);
}
