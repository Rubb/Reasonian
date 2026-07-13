/**
 * Jest setup file — DOM polyfill for Obsidian's custom HTMLElement helpers.
 *
 * Obsidian extends HTMLElement with createEl, createDiv, createSpan, empty,
 * addClass, removeClass, hasClass, toggleClass, setText, appendText, setAttr.
 *
 * This file patches these onto HTMLElement.prototype so UI tests work in jsdom.
 * Only activates when a DOM environment is available (jsdom or browser).
 *
 * Loaded via jest.config.cjs setupFiles: ["./tests/setup.ts"]
 */

// Only apply DOM polyfills when running in a DOM environment (jsdom)
if (typeof window !== "undefined" && typeof HTMLElement !== "undefined") {
	const domGlobal = window as Window & { activeDocument?: Document };
	if (!domGlobal.activeDocument) {
		domGlobal.activeDocument = window.document;
	}
	const domDocument = domGlobal.activeDocument;

	// Patch HTMLElement.prototype with Obsidian's DOM helpers

	function createEl(
		this: HTMLElement,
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
		if (options?.placeholder)
			el.setAttribute("placeholder", options.placeholder);
		if (options?.value) (el as HTMLInputElement).value = options.value;
		if (options?.attr) {
			for (const [key, value] of Object.entries(options.attr)) {
				el.setAttribute(key, value);
			}
		}
		this.appendChild(el);
		return el;
	}

	const proto = HTMLElement.prototype as any;

	proto.createEl = createEl;
	proto.createDiv = function (options?: any) {
		return createEl.call(this, "div", options);
	};
	proto.createSpan = function (options?: any) {
		return createEl.call(this, "span", options);
	};
	proto.empty = function () {
		this.innerHTML = "";
	};
	proto.addClass = function (...classes: string[]) {
		classes.forEach((cls) => this.classList.add(cls));
	};
	proto.removeClass = function (...classes: string[]) {
		classes.forEach((cls) => this.classList.remove(cls));
	};
	proto.hasClass = function (cls: string) {
		return this.classList.contains(cls);
	};
	proto.toggleClass = function (cls: string, state?: boolean) {
		if (state !== undefined) {
			this.classList.toggle(cls, state);
		} else {
			this.classList.toggle(cls);
		}
	};
	proto.setText = function (text: string) {
		this.textContent = text;
	};
	proto.appendText = function (text: string) {
		this.appendChild(domDocument.createTextNode(text));
	};
	proto.setAttr = function (attr: string, value: string) {
		this.setAttribute(attr, value);
	};
	proto.instanceOf = function (ctor: any) {
		return this instanceof ctor;
	};
}
