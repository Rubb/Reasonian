import { FileSystemAdapter } from "obsidian";

import { createReasonixPlanLoader } from "../../src/features/chat/rendering/InlineExitPlanMode";

describe("createReasonixPlanLoader", () => {
	const vaultRoot = "C:\\Users\\test\\vault";

	function makeApp() {
		const adapter = Object.assign(new FileSystemAdapter(vaultRoot), {
			exists: jest.fn().mockResolvedValue(true),
			read: jest.fn().mockResolvedValue("  # Verified plan  \n"),
		});
		return {
			app: { vault: { adapter } } as any,
			adapter,
		};
	}

	it("converts an absolute Reasonix plan path before using DataAdapter", async () => {
		const { app, adapter } = makeApp();
		const loader = createReasonixPlanLoader(app);

		await expect(
			loader("c:\\USERS\\TEST\\VAULT\\.reasonix\\plans\\plan.md"),
		).resolves.toBe("# Verified plan");
		expect(adapter.exists).toHaveBeenCalledWith(".reasonix/plans/plan.md");
		expect(adapter.read).toHaveBeenCalledWith(".reasonix/plans/plan.md");
	});

	it("returns null when the plan does not exist", async () => {
		const { app, adapter } = makeApp();
		adapter.exists.mockResolvedValue(false);

		await expect(
			createReasonixPlanLoader(app)(".reasonix/plans/missing.md"),
		).resolves.toBeNull();
		expect(adapter.read).not.toHaveBeenCalled();
	});

	it.each([
		["visible vault file", "Plans/plan.md"],
		["different hidden directory", ".claudian/plan.md"],
		["external path", "D:\\outside\\plan.md"],
	])("rejects a %s", async (_label, planPath) => {
		const { app, adapter } = makeApp();

		await expect(createReasonixPlanLoader(app)(planPath)).rejects.toThrow(
			"Invalid Reasonix plan path",
		);
		expect(adapter.read).not.toHaveBeenCalled();
	});
});
