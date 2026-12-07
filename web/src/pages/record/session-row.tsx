import {
	IconChevronDown,
	IconChevronRight,
	IconDownload,
	IconTrash,
} from "@tabler/icons-react";
import { useEffect, useMemo, useState } from "react";
import type { MediaSeek } from "../../components/media-player";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { IconButton } from "../../components/ui/icon-button";
import {
	type SessionRow as SessionRowData,
	sessionTitle,
} from "../../features/files/recording-groups";
import { transcriptKey } from "../../features/transcript-docs/transcript-docs-api";
import { useT } from "../../i18n/i18n-context";
import { downloadPaths, useDownload } from "../../lib/download";
import { formatDuration, formatSize } from "../../lib/format";
import { RecordingRow } from "./recording-row";
import { RecordingTitle } from "./recording-title";
import { TranscriptPanel } from "./transcript-panel";

export interface SessionRowProps {
	row: SessionRowData;
	retentionDays: number;
	playingId: string | null;
	seek: { fileId: string; media: MediaSeek } | null;
	transcribe: boolean;
	onSeek: (fileId: string, seconds: number) => void;
	onTogglePlay: (id: string) => void;
	/** Removes these files (one part, or the whole session); undo is offered. */
	onDelete: (ids: readonly string[], label: string) => void;
}

/**
 * One iOS recording session: its segments (one per minute by default)
 * collapsed into a single row that opens into "Phần 01…".
 */
export function SessionRow({
	row,
	retentionDays,
	playingId,
	seek,
	transcribe,
	onSeek,
	onTogglePlay,
	onDelete,
}: SessionRowProps) {
	const t = useT();
	const download = useDownload();
	const [open, setOpen] = useState(false);
	const parts = useMemo(
		() =>
			row.parts.map(({ item }) => ({
				fileId: item.id,
				durationS: item.durationS,
			})),
		[row.parts],
	);
	// A transcript click plays one of the segments: open the list to show it.
	// Every new seek reopens it, even after "Thu gọn".
	useEffect(() => {
		if (seek && row.parts.some(({ item }) => item.id === seek.fileId))
			setOpen(true);
	}, [seek, row.parts]);
	const defaultTitle = sessionTitle(row.createdAt);
	const title = row.title ?? defaultTitle;
	const id = `history-session-${row.sessionId.slice(0, 8)}`;

	return (
		<li
			data-id={id}
			className="grid gap-2 border-border-subtle border-t pt-3 first:border-t-0 first:pt-0"
		>
			<div className="flex items-center gap-2">
				{/* Inline-size containment: a long title truncates instead of
				    widening the row past the screen. */}
				<div className="min-w-0 flex-1 contain-inline-size">
					{/* Phones: the badge sits above the name, which keeps the width. */}
					<div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
						<span className="flex max-sm:basis-full">
							<Badge tone="primary">{t("record.session.badge")}</Badge>
						</span>
						<RecordingTitle
							title={row.title}
							defaultName={defaultTitle}
							transcriptKey={transcriptKey({ session: row.sessionId })}
							data-id={`${id}-title`}
						/>
					</div>
					<div className="text-muted text-sm">
						{t("record.session.meta", {
							count: row.parts.length,
							duration: formatDuration(row.durationS),
							size: formatSize(row.size),
						})}
					</div>
				</div>
				<Button
					size="sm"
					variant="ghost"
					data-id={`${id}-toggle`}
					aria-expanded={open}
					leadingIcon={
						open ? (
							<IconChevronDown size={16} aria-hidden="true" />
						) : (
							<IconChevronRight size={16} aria-hidden="true" />
						)
					}
					onClick={() => setOpen((value) => !value)}
				>
					{/* Icon only on phones, like the recordings' "Nghe lại". */}
					<span className="max-sm:sr-only">
						{open ? t("record.session.collapse") : t("record.session.expand")}
					</span>
				</Button>
				<Button
					size="sm"
					variant="ghost"
					data-id={`${id}-download-audio`}
					aria-label={t("record.session.downloadAudioLabel", { name: title })}
					leadingIcon={<IconDownload size={16} aria-hidden="true" />}
					onClick={() => download(downloadPaths.session(row.sessionId, title))}
				>
					<span className="max-sm:sr-only">
						{t("record.session.downloadAudio")}
					</span>
				</Button>
				<IconButton
					label={t("record.session.delete", { name: title })}
					data-id={`${id}-delete`}
					className="text-error!"
					icon={<IconTrash size={18} aria-hidden="true" />}
					onClick={() =>
						onDelete(
							row.parts.map(({ item }) => item.id),
							title,
						)
					}
				/>
			</div>
			{transcribe ? (
				<TranscriptPanel
					parts={parts}
					requested={row.parts.some(({ item }) => Boolean(item.transcript))}
					name={title}
					session={row.sessionId}
					onSeek={onSeek}
					data-id={`${id}-transcript`}
				/>
			) : null}
			{open ? (
				<ul className="m-0 grid list-none gap-3 border-border-subtle border-l-2 p-0 pl-3">
					{row.parts.map(({ index, item }) => {
						const part = t("record.session.part", {
							number: String(index + 1).padStart(2, "0"),
						});
						const label = `${title} — ${part}`;
						return (
							<RecordingRow
								key={item.id}
								item={item}
								displayName={part}
								retentionDays={retentionDays}
								playing={playingId === item.id}
								seek={seek?.fileId === item.id ? seek.media : null}
								onTogglePlay={() => onTogglePlay(item.id)}
								onDelete={() => onDelete([item.id], label)}
							/>
						);
					})}
				</ul>
			) : null}
		</li>
	);
}
