/**
 * Obsidian API mock for testing Reasonian plugin.
 *
 * Provides minimal mocks for all Obsidian classes/functions used by the plugin.
 * Adapted from the ROdep project mock pattern.
 *
 * Usage: jest.config.cjs moduleNameMapper redirects "obsidian" → this file.
 */

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

const domDocument =
	typeof window !== "undefined" ? window.document : (global as any).document;

function createElement(
	tag: string,
	options?: {
		cls?: string;
		text?: string;
		type?: string;
		placeholder?: string;
		value?: string;
		attr?: Record<string, string>;
	},
): HTMLElement {
	const el = domDocument.createElement(tag);
	if (options?.cls) el.className = options.cls;
	if (options?.text) el.textContent = options.text;
	if (options?.type) el.setAttribute("type", options.type);
	if (options?.placeholder) el.setAttribute("placeholder", options.placeholder);
	if (options?.value) (el as HTMLInputElement).value = options.value;
	if (options?.attr) {
		for (const [key, value] of Object.entries(options.attr)) {
			el.setAttribute(key, value);
		}
	}
	return el;
}

// ---------------------------------------------------------------------------
// TFile / TFolder
// ---------------------------------------------------------------------------

export class TFile {
	path: string;
	name: string;
	extension: string;
	basename: string;
	parent: TFolder | null = null;
	stat: { mtime: number; ctime: number; size: number } = {
		mtime: Date.now(),
		ctime: Date.now(),
		size: 0,
	};
	vault: any = null;

	constructor(path: string = "") {
		this.path = path;
		this.name = path.split("/").pop() ?? "";
		this.extension = this.name.includes(".")
			? this.name.split(".").pop()!
			: "";
		this.basename = this.name.replace(/\.[^.]+$/, "");
	}
}

export class TFolder {
	path: string;
	name: string;
	children: (TFile | TFolder)[] = [];

	constructor(path: string = "") {
		this.path = path;
		this.name = path.split("/").pop() ?? "";
	}

	isRoot(): boolean {
		return this.path === "";
	}
}

// ---------------------------------------------------------------------------
// Vault — stateful mock
// ---------------------------------------------------------------------------

export class Vault {
	_files: TFile[] = [];

	getFiles(): TFile[] {
		return [...this._files];
	}

	getMarkdownFiles(): TFile[] {
		return this._files.filter((f) => f.extension === "md");
	}

	async read(_file: TFile): Promise<string> {
		return "";
	}

	async modify(_file: TFile, _content: string): Promise<void> {}

	async create(_path: string, _content: string): Promise<TFile> {
		const file = new TFile(_path);
		this._files.push(file);
		return file;
	}

	async delete(_file: TFile, _force?: boolean): Promise<void> {
		this._files = this._files.filter((f) => f.path !== _file.path);
	}

	async rename(_file: TFile, _newPath: string): Promise<void> {
		_file.path = _newPath;
		_file.name = _newPath.split("/").pop() ?? "";
	}

	async exists(_path: string): Promise<boolean> {
		return this._files.some((f) => f.path === _path);
	}

	async write(_file: TFile | string, _content: string): Promise<void> {}

	async readBinary(_file: TFile): Promise<ArrayBuffer> {
		return new ArrayBuffer(0);
	}

	getAbstractFileByPath(path: string): TFile | TFolder | null {
		return this._files.find((f) => f.path === path) ?? null;
	}

	getResourcePath(_file: TFile): string {
		return `app://local/${_file.path}`;
	}

	/** Test helper — seed vault with files */
	__seed(files: string[]): void {
		this._files = files.map((p) => {
			const f = new TFile(p);
			f.vault = this;
			return f;
		});
	}
}

// ---------------------------------------------------------------------------
// MetadataCache — minimal stub
// ---------------------------------------------------------------------------

export class MetadataCache {
	getFileCache(_file: TFile): any {
		return null;
	}

	getFirstLinkpathDest(_linkpath: string, _sourcePath: string): TFile | null {
		return null;
	}

	on(_name: string, _callback: (...args: any[]) => void): any {
		return { _: true };
	}

	off(_ref: any): void {}
	offref(_ref: any): void {}
}

// ---------------------------------------------------------------------------
// WorkspaceLeaf / Workspace — minimal stubs
// ---------------------------------------------------------------------------

export class WorkspaceLeaf {
	view: any = null;
	id: string = "";

	openView(_view: any): Promise<void> {
		return Promise.resolve();
	}
}

export class Workspace {
	leaves: WorkspaceLeaf[] = [];

	getActiveViewOfType(_type: any): any {
		return null;
	}

	getLeaf(_newLeaf?: boolean): WorkspaceLeaf {
		return new WorkspaceLeaf();
	}

	on(_name: string, _callback: (...args: any[]) => void): any {
		return { _: true };
	}

	off(_ref: any): void {}
	offref(_ref: any): void {}

	trigger(_name: string, ..._args: any[]): void {}
}

// ---------------------------------------------------------------------------
// SecretStorage — stub
// ---------------------------------------------------------------------------

export class SecretStorage {
	private secrets = new Map<string, string>();

	getSecret(id: string): string | null {
		return this.secrets.get(id) ?? null;
	}

	setSecret(id: string, secret: string): void {
		this.secrets.set(id, secret);
	}

	listSecrets(): string[] {
		return [...this.secrets.keys()];
	}
}

export class FileSystemAdapter {
	constructor(private basePath: string = "") {}

	getBasePath(): string {
		return this.basePath;
	}
}

// ---------------------------------------------------------------------------
// App — composed mock
// ---------------------------------------------------------------------------

export class App {
	vault: Vault;
	metadataCache: MetadataCache;
	workspace: Workspace;
	secretStorage: SecretStorage;

	constructor() {
		this.vault = new Vault();
		this.metadataCache = new MetadataCache();
		this.workspace = new Workspace();
		this.secretStorage = new SecretStorage();
	}
}

// ---------------------------------------------------------------------------
// Notice — static capture pattern
// ---------------------------------------------------------------------------

export class Notice {
	static messages: string[] = [];

	static clear(): void {
		Notice.messages = [];
	}

	constructor(message: string, _duration?: number) {
		Notice.messages.push(message);
	}

	hide(): void {}
}

// ---------------------------------------------------------------------------
// Plugin — base class with lifecycle tracking
// ---------------------------------------------------------------------------

export class Plugin {
	app: App;
	manifest: any = {};
	private _events: any[] = [];
	private _intervals: number[] = [];

	constructor(app: App, manifest: any) {
		this.app = app;
		this.manifest = manifest;
	}

	async onload(): Promise<void> {}
	async onunload(): Promise<void> {}

	registerEvent(_ref: any): void {
		this._events.push(_ref);
	}

	registerInterval(interval: number): void {
		this._intervals.push(interval);
	}

	registerDomEvent(
		_el: HTMLElement,
		_type: string,
		_callback: (...args: any[]) => void,
	): void {}

	addCommand(_command: any): void {}
	addRibbonIcon(_icon: string, _title: string, _callback: () => void): void {}
	addSettingTab(_tab: any): void {}

	/** Test helper — get registered event count */
	__getRegisteredEventCount(): number {
		return this._events.length;
	}

	/** Test helper — get registered interval count */
	__getRegisteredIntervalCount(): number {
		return this._intervals.length;
	}
}

// ---------------------------------------------------------------------------
// PluginSettingTab — base class for settings
// ---------------------------------------------------------------------------

export class PluginSettingTab {
	app: App;
	plugin: Plugin;
	containerEl: HTMLElement;

	constructor(app: App, plugin: Plugin) {
		this.app = app;
		this.plugin = plugin;
		this.containerEl = createElement("div");
	}

	display(): void {}
}

// ---------------------------------------------------------------------------
// ItemView — base class for views
// ---------------------------------------------------------------------------

export class ItemView {
	app: App;
	containerEl: HTMLElement;
	leaf: WorkspaceLeaf;

	constructor(leaf: WorkspaceLeaf) {
		this.app = new App();
		this.leaf = leaf;
		this.containerEl = createElement("div");
	}

	async onOpen(): Promise<void> {}
	async onClose(): Promise<void> {}
	getViewType(): string {
		return "";
	}
	getDisplayText(): string {
		return "";
	}
}

// ---------------------------------------------------------------------------
// Modal — base class for modals
// ---------------------------------------------------------------------------

export class Modal {
	app: App;
	modalEl: HTMLElement;
	contentEl: HTMLElement;
	scope: Scope;

	constructor(app: App) {
		this.app = app;
		this.modalEl = createElement("div");
		this.contentEl = createElement("div");
		this.modalEl.appendChild(this.contentEl);
		this.scope = new Scope();
	}

	open(): void {}
	close(): void {}
	onOpen(): void {}
	onClose(): void {}
}

// ---------------------------------------------------------------------------
// Scope — keyboard shortcut scoping
// ---------------------------------------------------------------------------

export class Scope {
	private _keys: Map<string, () => boolean | void> = new Map();

	register(
		_modifiers: string[],
		_key: string,
		_callback: (evt: KeyboardEvent) => boolean | void,
	): void {}
}

// ---------------------------------------------------------------------------
// Setting — full mock with real DOM elements
// ---------------------------------------------------------------------------

export class Setting {
	settingEl: HTMLElement;
	nameEl: HTMLElement;
	descEl: HTMLElement;
	controlEl: HTMLElement;
	private _name: string = "";
	private _desc: string = "";

	constructor(containerEl: HTMLElement) {
		this.settingEl = createElement("div", { cls: "setting-item" });
		this.nameEl = createElement("div", { cls: "setting-item-name" });
		this.descEl = createElement("div", { cls: "setting-item-description" });
		this.controlEl = createElement("div", { cls: "setting-item-control" });
		this.settingEl.appendChild(this.nameEl);
		this.settingEl.appendChild(this.descEl);
		this.settingEl.appendChild(this.controlEl);
		containerEl.appendChild(this.settingEl);
	}

	setName(name: string | DocumentFragment): this {
		this._name = typeof name === "string" ? name : name.textContent ?? "";
		this.nameEl.textContent = this._name;
		return this;
	}

	setDesc(desc: string | DocumentFragment): this {
		this._desc = typeof desc === "string" ? desc : desc.textContent ?? "";
		this.descEl.textContent = this._desc;
		return this;
	}

	setClass(cls: string): this {
		this.settingEl.classList.add(cls);
		return this;
	}

	setDisabled(disabled: boolean): this {
		if (disabled) {
			this.settingEl.classList.add("is-disabled");
		} else {
			this.settingEl.classList.remove("is-disabled");
		}
		return this;
	}

	addText(cb?: (text: any) => void): this {
		const input = createElement("input", { type: "text" });
		const textComponent = {
			inputEl: input,
			setPlaceholder: function (p: string) {
				input.placeholder = p;
				return this;
			},
			setValue: function (v: string) {
				input.value = v;
				return this;
			},
			onChange: function (_cb: (value: string) => any) {
				input.addEventListener("change", () => _cb(input.value));
				return this;
			},
			onChange_: function (_cb: (value: string) => any) {
				input.addEventListener("change", () => _cb(input.value));
				return this;
			},
		};
		this.controlEl.appendChild(input);
		if (cb) cb(textComponent);
		return this;
	}

	addTextArea(cb?: (text: any) => void): this {
		const textarea = createElement("textarea");
		const textComponent = {
			inputEl: textarea,
			setPlaceholder: function (p: string) {
				textarea.placeholder = p;
				return this;
			},
			setValue: function (v: string) {
				textarea.value = v;
				return this;
			},
			onChange: function (_cb: (value: string) => any) {
				textarea.addEventListener("change", () => _cb(textarea.value));
				return this;
			},
		};
		this.controlEl.appendChild(textarea);
		if (cb) cb(textComponent);
		return this;
	}

	addToggle(cb?: (toggle: any) => void): this {
		const toggleEl = createElement("div", { cls: "checkbox-container" });
		const toggleComponent = {
			toggleEl,
			setValue: function (v: boolean) {
				if (v) toggleEl.classList.add("is-enabled");
				else toggleEl.classList.remove("is-enabled");
				return this;
			},
			onChange: function (_cb: (value: boolean) => any) {
				toggleEl.addEventListener("click", () => {
					const enabled = toggleEl.classList.toggle("is-enabled");
					_cb(enabled);
				});
				return this;
			},
		};
		this.controlEl.appendChild(toggleEl);
		if (cb) cb(toggleComponent);
		return this;
	}

	addDropdown(cb?: (dropdown: any) => void): this {
		const selectEl = createElement("select") as HTMLSelectElement;
		const dropdownComponent = {
			selectEl,
			addOption: function (value: string, label: string) {
				const opt = createElement("option", { value, text: label });
				selectEl.appendChild(opt);
				return this;
			},
			setValue: function (v: string) {
				selectEl.value = v;
				return this;
			},
			onChange: function (_cb: (value: string) => any) {
				selectEl.addEventListener("change", () => _cb(selectEl.value));
				return this;
			},
		};
		this.controlEl.appendChild(selectEl);
		if (cb) cb(dropdownComponent);
		return this;
	}

	addButton(cb?: (button: any) => void): this {
		const buttonEl = createElement("button");
		const buttonComponent = {
			buttonEl,
			setButtonText: function (text: string) {
				buttonEl.textContent = text;
				return this;
			},
			setCta: function () {
				buttonEl.classList.add("mod-cta");
				return this;
			},
			setWarning: function () {
				buttonEl.classList.add("mod-warning");
				return this;
			},
			onClick: function (_cb: () => any) {
				buttonEl.addEventListener("click", () => _cb());
				return this;
			},
		};
		this.controlEl.appendChild(buttonEl);
		if (cb) cb(buttonComponent);
		return this;
	}

	addComponent<T>(component: (containerEl: HTMLElement) => T): this {
		component(this.controlEl);
		return this;
	}

	addExtraButton(cb?: (button: any) => void): this {
		const buttonEl = createElement("button", {
			cls: "clickable-icon",
		});
		const buttonComponent = {
			buttonEl,
			setTooltip: function (_tooltip: string) {
				buttonEl.title = _tooltip;
				return this;
			},
			setIcon: function (_icon: string) {
				buttonEl.setAttribute("data-icon", _icon);
				return this;
			},
			onClick: function (_cb: () => any) {
				buttonEl.addEventListener("click", () => _cb());
				return this;
			},
		};
		this.controlEl.appendChild(buttonEl);
		if (cb) cb(buttonComponent);
		return this;
	}

	addSlider(cb?: (slider: any) => void): this {
		const input = createElement("input", { type: "range" });
		const sliderComponent = {
			inputEl: input,
			setLimits: function (_min: number, _max: number, _step: number) {
				input.min = String(_min);
				input.max = String(_max);
				input.step = String(_step);
				return this;
			},
			setValue: function (v: number) {
				input.value = String(v);
				return this;
			},
			setDynamicTooltip: function () {
				return this;
			},
			onChange: function (_cb: (value: number) => any) {
				input.addEventListener("change", () =>
					_cb(Number(input.value)),
				);
				return this;
			},
		};
		this.controlEl.appendChild(input);
		if (cb) cb(sliderComponent);
		return this;
	}

	clear(): this {
		this.settingEl.empty?.();
		return this;
	}
}

export class SecretComponent {
	private inputEl: HTMLInputElement;

	constructor(_app: App, containerEl: HTMLElement) {
		this.inputEl = createElement("input", { type: "password" }) as HTMLInputElement;
		containerEl.appendChild(this.inputEl);
	}

	setValue(value: string): this {
		this.inputEl.value = value;
		return this;
	}

	onChange(cb: (value: string) => unknown): this {
		this.inputEl.addEventListener("change", () => cb(this.inputEl.value));
		return this;
	}
}

// ---------------------------------------------------------------------------
// Menu — context menu stub
// ---------------------------------------------------------------------------

export class Menu {
	private _items: { title: string; callback: () => void }[] = [];

	addItem(cb: (item: any) => void): this {
		const item = {
			title: "",
			setTitle: (t: string) => {
				item.title = t;
				return item;
			},
			setIcon: (_i: string) => item,
			setDisabled: (_d: boolean) => item,
			onClick: (callback: () => void) => {
				item.callback = callback;
			},
		};
		cb(item);
		this._items.push(item);
		return this;
	}

	addSeparator(): this {
		return this;
	}

	showAtPosition(_position: { x: number; y: number }): void {}

	/** Test helper — get menu items */
	__getItems(): { title: string; callback: () => void }[] {
		return [...this._items];
	}
}

// ---------------------------------------------------------------------------
// setIcon — no-op
// ---------------------------------------------------------------------------

export function setIcon(_el: HTMLElement, _iconName: string): void {}

// ---------------------------------------------------------------------------
// parseYaml / stringifyYaml — delegate to js-yaml
// ---------------------------------------------------------------------------

let yamlLib: any;
try {
	yamlLib = require("js-yaml");
} catch {
	yamlLib = null;
}

export function parseYaml(yaml: string): unknown {
	if (yamlLib) return yamlLib.load(yaml);
	// Fallback: basic JSON parse for simple YAML
	try {
		return JSON.parse(yaml);
	} catch {
		return {};
	}
}

export function stringifyYaml(obj: unknown): string {
	if (yamlLib) return yamlLib.dump(obj, { lineWidth: -1 });
	return JSON.stringify(obj, null, 2);
}

// ---------------------------------------------------------------------------
// normalizePath — Obsidian path normalization
// ---------------------------------------------------------------------------

export function normalizePath(path: string): string {
	return path.replace(/\\/g, "/").replace(/\/+/g, "/");
}

// ---------------------------------------------------------------------------
// ButtonComponent — standalone button
// ---------------------------------------------------------------------------

export class ButtonComponent {
	buttonEl: HTMLElement;

	constructor(containerEl: HTMLElement) {
		this.buttonEl = createElement("button");
		containerEl.appendChild(this.buttonEl);
	}

	setButtonText(text: string): this {
		this.buttonEl.textContent = text;
		return this;
	}

	setIcon(icon: string): this {
		this.buttonEl.setAttribute("data-icon", icon);
		return this;
	}

	setCta(): this {
		this.buttonEl.classList.add("mod-cta");
		return this;
	}

	onClick(cb: () => any): this {
		this.buttonEl.addEventListener("click", () => cb());
		return this;
	}
}

// ---------------------------------------------------------------------------
// moment — minimal stub
// ---------------------------------------------------------------------------

export function moment(input?: any): any {
	const d = input ? new Date(input) : new Date();
	return {
		format: (fmt: string) => {
			if (fmt === "YYYY-MM-DD") return d.toISOString().slice(0, 10);
			if (fmt === "YYYY-MM-DD HH:mm") return d.toISOString().slice(0, 16).replace("T", " ");
			return d.toISOString();
		},
		fromNow: () => "just now",
		isValid: () => !isNaN(d.getTime()),
		unix: () => Math.floor(d.getTime() / 1000),
		valueOf: () => d.getTime(),
	};
}
moment.unix = (ts: number) => moment(new Date(ts * 1000));

// ---------------------------------------------------------------------------
// EventRef — type-only export
// ---------------------------------------------------------------------------

export interface EventRef {
	_: string;
}

// ---------------------------------------------------------------------------
// Editor — type-only stub
// ---------------------------------------------------------------------------

export interface Editor {
	getValue(): string;
	setValue(content: string): void;
	getSelection(): string;
	replaceSelection(text: string): void;
	getCursor(): { line: number; ch: number };
}

// ---------------------------------------------------------------------------
// MarkdownView — type-only stub
// ---------------------------------------------------------------------------

export class MarkdownView {
	file: TFile | null = null;
	editor: Editor = null as any;
}

// ---------------------------------------------------------------------------
// Component — lifecycle base class
// ---------------------------------------------------------------------------

export class Component {
	private _children: Component[] = [];
	private _events: any[] = [];

	load(): void {}
	unload(): void {}

	registerEvent(_ref: any): void {
		this._events.push(_ref);
	}

	registerDomEvent(
		_el: HTMLElement,
		_type: string,
		_callback: (...args: any[]) => void,
	): void {}

	addChild(child: Component): Component {
		this._children.push(child);
		child.load();
		return child;
	}

	removeChild(child: Component): void {
		child.unload();
		this._children = this._children.filter((c) => c !== child);
	}

	/** Test helper */
	__getRegisteredEventCount(): number {
		return this._events.length;
	}
}
