import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { SplitTimeline } from "./split-timeline";

function Harness({ initial = [] }: { initial?: number[] }) {
	const [marks, setMarks] = useState<number[]>(initial);
	return (
		<SplitTimeline
			fileId="f1"
			durationS={300}
			video={false}
			marks={marks}
			onMarksChange={setMarks}
			disabled={false}
		/>
	);
}

describe("SplitTimeline", () => {
	it("adds typed points in order and lists the parts they make", async () => {
		render(<Harness />);
		expect(
			screen.getByText("Chưa có mốc cắt nào — thêm ít nhất một mốc."),
		).toBeInTheDocument();
		const typed = screen.getByLabelText("Mốc tự nhập");
		await userEvent.type(typed, "2:00{Enter}");
		await userEvent.type(typed, "45{Enter}");
		expect(screen.getByText("Sẽ ra 3 đoạn")).toBeInTheDocument();
		expect(screen.getByText("Đoạn 1: 0:00 – 0:45 (0:45)")).toBeInTheDocument();
		expect(screen.getByText("Đoạn 3: 2:00 – 5:00 (3:00)")).toBeInTheDocument();
	});

	it("explains why a point is refused", async () => {
		render(<Harness initial={[60]} />);
		const typed = screen.getByLabelText("Mốc tự nhập");
		await userEvent.type(typed, "abc{Enter}");
		expect(screen.getByRole("alert")).toHaveTextContent(
			"Nhập thời điểm dạng giây, m:ss hoặc h:mm:ss.",
		);
		await userEvent.clear(typed);
		await userEvent.type(typed, "1:00.5{Enter}");
		expect(screen.getByRole("alert")).toHaveTextContent(
			"Đã có mốc cách đó chưa tới 1 giây.",
		);
		await userEvent.clear(typed);
		await userEvent.type(typed, "4:59.5{Enter}");
		expect(screen.getByRole("alert")).toHaveTextContent(
			"Mốc phải cách đầu và cuối tệp ít nhất 1 giây.",
		);
	});

	it("adds a point where the time bar is, and removes one", async () => {
		render(<Harness />);
		fireEvent.change(screen.getByLabelText(/Thanh thời gian/), {
			target: { value: "90" },
		});
		await userEvent.click(
			screen.getByRole("button", { name: "Thêm mốc tại 1:30" }),
		);
		expect(screen.getByText("Sẽ ra 2 đoạn")).toBeInTheDocument();
		await userEvent.click(screen.getByRole("button", { name: "Bỏ mốc 1:30" }));
		expect(
			screen.getByText("Chưa có mốc cắt nào — thêm ít nhất một mốc."),
		).toBeInTheDocument();
	});
});
