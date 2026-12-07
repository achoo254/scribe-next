import {
	IconPlayerPauseFilled,
	IconPlayerPlayFilled,
	IconVolume,
	IconVolumeOff,
} from "@tabler/icons-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { useT } from "../i18n/i18n-context";
import { useMediaSource } from "../lib/download";
import { formatClock } from "../lib/format";
import { IconButton } from "./ui/icon-button";

export interface MediaPlayerProps {
	fileId: string;
	/** Screen recordings play in a native <video>. */
	video?: boolean;
	/**
	 * Duration measured by the backend. MediaRecorder webm often has no
	 * duration in its container (`audio.duration` is Infinity), so this is
	 * the total until the element reports a real one.
	 */
	durationS?: number;
	/** Jump here and play; a new object (same time) jumps again. */
	seek?: MediaSeek | null;
	/** Seconds into the file, as the element reports them while playing. */
	onTimeUpdate?: (seconds: number) => void;
	"data-id"?: string;
}

export interface MediaSeek {
	time: number;
}

/**
 * Applies `seek` once the element exists (the iOS app loads it async) and
 * knows its duration: before `loadedmetadata`, Safari may drop the jump.
 */
function useSeek(
	element: RefObject<HTMLMediaElement | null>,
	seek: MediaSeek | null | undefined,
): void {
	useEffect(() => {
		const media = element.current;
		if (!media || !seek) return;
		const jump = () => {
			media.currentTime = seek.time;
			media.play().catch(() => undefined);
		};
		if (media.readyState >= HTMLMediaElement.HAVE_METADATA) {
			jump();
			return;
		}
		media.addEventListener("loadedmetadata", jump, { once: true });
		return () => media.removeEventListener("loadedmetadata", jump);
	}, [element, seek]);
}

/**
 * Plays a stored file from `/api/files/:id` (HTTP Range on the web; a
 * cached local copy in the iOS app). Audio gets a compact bar whose volume
 * slider pops up above the speaker button instead of covering the seek bar.
 */
export function MediaPlayer({
	fileId,
	video = false,
	durationS,
	seek,
	onTimeUpdate,
	"data-id": dataId,
}: MediaPlayerProps) {
	const t = useT();
	const { src, error } = useMediaSource(fileId);
	if (error) {
		return (
			<p data-id={dataId} role="alert" className="m-0 text-error text-sm">
				{t("ui.player.playFailed", { error })}
			</p>
		);
	}
	if (!src) {
		return (
			<p data-id={dataId} aria-live="polite" className="m-0 text-muted text-sm">
				{t("ui.player.loadingRecording")}
			</p>
		);
	}
	if (video) {
		return (
			<VideoPlayer
				src={src}
				seek={seek}
				onTimeUpdate={onTimeUpdate}
				data-id={dataId}
			/>
		);
	}
	return (
		<AudioPlayer
			src={src}
			durationS={durationS}
			seek={seek}
			onTimeUpdate={onTimeUpdate}
			data-id={dataId}
		/>
	);
}

interface ElementPlayerProps {
	src: string;
	seek?: MediaSeek | null;
	/** Seconds into the file, as the element reports them while playing. */
	onTimeUpdate?: (seconds: number) => void;
	"data-id"?: string;
}

function VideoPlayer({
	src,
	seek,
	onTimeUpdate,
	"data-id": dataId,
}: ElementPlayerProps) {
	const video = useRef<HTMLVideoElement>(null);
	useSeek(video, seek);
	return (
		// biome-ignore lint/a11y/useMediaCaption: user recordings have no captions
		<video
			ref={video}
			data-id={dataId}
			src={src}
			controls
			preload="metadata"
			onTimeUpdate={(event) => onTimeUpdate?.(event.currentTarget.currentTime)}
			className="block max-h-90 w-full rounded-md bg-surface-subtle"
		/>
	);
}

export interface AudioPlayerProps extends ElementPlayerProps {
	durationS?: number;
	/** Starts playing as soon as it can (the next segment of a session). */
	autoPlay?: boolean;
	onEnded?: () => void;
}

/**
 * Compact audio bar for a ready `src`. The transcript reader renders one per
 * segment (`key` = file id), so changing segment starts from a clean element.
 */
export function AudioPlayer({
	src,
	durationS,
	seek,
	autoPlay = false,
	onTimeUpdate,
	onEnded,
	"data-id": dataId,
}: AudioPlayerProps) {
	const t = useT();
	const audio = useRef<HTMLAudioElement>(null);
	useSeek(audio, seek);
	const [playing, setPlaying] = useState(false);
	const [currentTime, setCurrentTime] = useState(0);
	const [duration, setDuration] = useState(
		durationS && durationS > 0 ? durationS : 0,
	);
	const [volume, setVolume] = useState(1);
	const [muted, setMuted] = useState(false);
	const hasDuration = Number.isFinite(duration) && duration > 0;

	function readDuration(): void {
		const element = audio.current;
		if (element && Number.isFinite(element.duration) && element.duration > 0) {
			setDuration(element.duration);
		}
	}

	function togglePlay(): void {
		const element = audio.current;
		if (!element) return;
		if (element.paused) void element.play();
		else element.pause();
	}

	return (
		<div
			data-id={dataId}
			className="flex w-full items-center gap-2 rounded-full border border-border-subtle bg-surface-subtle py-1 pr-2 pl-1"
		>
			{/* biome-ignore lint/a11y/useMediaCaption: user recordings have no captions */}
			<audio
				ref={audio}
				src={src}
				preload="metadata"
				autoPlay={autoPlay}
				onLoadedMetadata={readDuration}
				onDurationChange={readDuration}
				onTimeUpdate={(event) => {
					const time = event.currentTarget.currentTime;
					setCurrentTime(time);
					onTimeUpdate?.(time);
				}}
				onPlay={() => setPlaying(true)}
				onPause={() => setPlaying(false)}
				onEnded={() => {
					setPlaying(false);
					onEnded?.();
				}}
				onVolumeChange={(event) => {
					setVolume(event.currentTarget.volume);
					setMuted(event.currentTarget.muted);
				}}
			/>
			<IconButton
				size="sm"
				label={playing ? t("ui.player.pause") : t("ui.player.play")}
				data-id={dataId ? `${dataId}-play` : undefined}
				icon={
					playing ? (
						<IconPlayerPauseFilled size={18} aria-hidden="true" />
					) : (
						<IconPlayerPlayFilled size={18} aria-hidden="true" />
					)
				}
				onClick={togglePlay}
			/>
			<span className="flex-none font-mono text-muted text-xs tabular-nums">
				{formatClock(currentTime)} / {hasDuration ? formatClock(duration) : "—"}
			</span>
			<input
				type="range"
				aria-label={t("ui.player.seek")}
				data-id={dataId ? `${dataId}-seek` : undefined}
				min={0}
				max={hasDuration ? duration : 0}
				step={0.01}
				value={currentTime}
				disabled={!hasDuration}
				onChange={(event) => {
					if (audio.current)
						audio.current.currentTime = Number(event.target.value);
				}}
				className="min-w-0 flex-1 cursor-pointer accent-primary disabled:cursor-default disabled:opacity-45 pointer-coarse:h-11"
			/>
			<div className="group relative flex flex-none items-center">
				<IconButton
					size="sm"
					label={muted ? t("ui.player.unmute") : t("ui.player.mute")}
					data-id={dataId ? `${dataId}-mute` : undefined}
					icon={
						muted || volume === 0 ? (
							<IconVolumeOff size={18} aria-hidden="true" />
						) : (
							<IconVolume size={18} aria-hidden="true" />
						)
					}
					onClick={() => {
						if (audio.current) audio.current.muted = !audio.current.muted;
					}}
				/>
				<div className="invisible absolute bottom-full left-1/2 z-10 mb-1.5 -translate-x-1/2 rounded-sm border border-border bg-surface px-1.5 py-2.5 opacity-0 shadow-md transition-opacity group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100">
					<input
						type="range"
						aria-label={t("ui.player.volume")}
						data-id={dataId ? `${dataId}-volume` : undefined}
						min={0}
						max={1}
						step={0.05}
						value={muted ? 0 : volume}
						onChange={(event) => {
							const element = audio.current;
							if (!element) return;
							const next = Number(event.target.value);
							element.volume = next;
							element.muted = next === 0;
						}}
						className="h-22 w-1.5 cursor-pointer accent-primary [direction:rtl] [writing-mode:vertical-lr]"
					/>
				</div>
			</div>
		</div>
	);
}
