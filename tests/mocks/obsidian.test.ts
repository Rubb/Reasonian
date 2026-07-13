/**
 * Smoke test — verifies the Obsidian mock layer works.
 *
 * @jest-environment jsdom
 */

import { App, Notice, Setting, Modal, Menu, TFile, setIcon, parseYaml, stringifyYaml, normalizePath, Component } from "obsidian";

describe("Obsidian mock layer", () => {
	describe("Notice", () => {
		beforeEach(() => Notice.clear());

		it("captures messages statically", () => {
			new Notice("hello");
			new Notice("world");
			expect(Notice.messages).toEqual(["hello", "world"]);
		});

		it("clears captured messages", () => {
			new Notice("test");
			Notice.clear();
			expect(Notice.messages).toEqual([]);
		});
	});

	describe("App", () => {
		it("has vault, metadataCache, workspace, secretStorage", () => {
			const app = new App();
			expect(app.vault).toBeDefined();
			expect(app.metadataCache).toBeDefined();
			expect(app.workspace).toBeDefined();
			expect(app.secretStorage).toBeDefined();
		});
	});

	describe("TFile", () => {
		it("parses path components", () => {
			const file = new TFile("notes/my-note.md");
			expect(file.path).toBe("notes/my-note.md");
			expect(file.name).toBe("my-note.md");
			expect(file.basename).toBe("my-note");
			expect(file.extension).toBe("md");
		});
	});

	describe("Setting", () => {
		it("creates DOM elements", () => {
			const container = document.createElement("div");
			const setting = new Setting(container);
			setting.setName("Test Name").setDesc("Test description");
			expect(setting.settingEl).toBeDefined();
			expect(setting.nameEl.textContent).toBe("Test Name");
			expect(setting.descEl.textContent).toBe("Test description");
		});

		it("adds text input", () => {
			const container = document.createElement("div");
			const setting = new Setting(container);
			let captured: any = null;
			setting.addText((text) => {
				captured = text;
				text.setPlaceholder("Enter value").setValue("default");
			});
			expect(captured).toBeDefined();
			expect(captured.inputEl.placeholder).toBe("Enter value");
			expect(captured.inputEl.value).toBe("default");
		});

		it("adds toggle", () => {
			const container = document.createElement("div");
			const setting = new Setting(container);
			let captured: any = null;
			setting.addToggle((toggle) => {
				captured = toggle;
				toggle.setValue(true);
			});
			expect(captured).toBeDefined();
			expect(captured.toggleEl.classList.contains("is-enabled")).toBe(true);
		});
	});

	describe("Modal", () => {
		it("has contentEl and modalEl", () => {
			const app = new App();
			const modal = new Modal(app);
			expect(modal.contentEl).toBeDefined();
			expect(modal.modalEl).toBeDefined();
			expect(modal.modalEl.contains(modal.contentEl)).toBe(true);
		});
	});

	describe("Menu", () => {
		it("collects items", () => {
			const menu = new Menu();
			menu.addItem((item) => item.setTitle("Option A"));
			menu.addItem((item) => item.setTitle("Option B"));
			const items = menu.__getItems();
			expect(items).toHaveLength(2);
			expect(items[0].title).toBe("Option A");
		});
	});

	describe("setIcon", () => {
		it("is callable without error", () => {
			const el = document.createElement("div");
			expect(() => setIcon(el, "cpu")).not.toThrow();
		});
	});

	describe("parseYaml / stringifyYaml", () => {
		it("round-trips simple objects", () => {
			const obj = { key: "value", num: 42 };
			const yaml = stringifyYaml(obj);
			const parsed = parseYaml(yaml) as any;
			expect(parsed.key).toBe("value");
			expect(parsed.num).toBe(42);
		});
	});

	describe("normalizePath", () => {
		it("normalizes slashes", () => {
			expect(normalizePath("notes\\\\folder//file.md")).toBe("notes/folder/file.md");
		});
	});

	describe("Component", () => {
		it("tracks registered events", () => {
			const comp = new Component();
			comp.registerEvent({ _: "test" });
			comp.registerEvent({ _: "test2" });
			expect(comp.__getRegisteredEventCount()).toBe(2);
		});
	});
});
