"use strict";

const {
	Plugin, PluginSettingTab, Setting, Modal,
	EditorSuggest, AbstractInputSuggest, normalizePath,
} = require("obsidian");

const DAY_NAMES = {
	en: ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"],
	es: ["domingo","lunes","martes","miércoles","jueves","viernes","sábado"],
};

const MONTHS = {
	en: ["January","February","March","April","May","June","July","August","September","October","November","December"],
	es: ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"],
};

function today() {
	const d = new Date();
	d.setHours(0, 0, 0, 0);
	return d;
}

function shift(date, n) {
	const d = new Date(date);
	d.setDate(d.getDate() + n);
	return d;
}

function lastWeekday(dow) {
	const t = today();
	return shift(t, -((t.getDay() - dow + 7) % 7 || 7));
}

function nextWeekday(dow) {
	const t = today();
	return shift(t, (dow - t.getDay() + 7) % 7 || 7);
}

function buildExpressions() {
	const base = [
		{ keys: { en: ["today"],               es: ["hoy"]           }, label: { en: "Today",               es: "Hoy"           }, resolve: () => today()           },
		{ keys: { en: ["yesterday"],            es: ["ayer"]          }, label: { en: "Yesterday",           es: "Ayer"          }, resolve: () => shift(today(), -1) },
		{ keys: { en: ["tomorrow"],             es: ["mañana"]        }, label: { en: "Tomorrow",            es: "Mañana"        }, resolve: () => shift(today(),  1) },
		{ keys: { en: ["day before yesterday"], es: ["anteayer"]      }, label: { en: "Day before yesterday",es: "Anteayer"      }, resolve: () => shift(today(), -2) },
		{ keys: { en: ["day after tomorrow"],   es: ["pasado mañana"] }, label: { en: "Day after tomorrow",  es: "Pasado mañana" }, resolve: () => shift(today(),  2) },
	];

	const weekdays = Array.from({ length: 7 }, (_, i) => [
		{
			keys:    { en: [`last ${DAY_NAMES.en[i].toLowerCase()}`, DAY_NAMES.en[i].toLowerCase()], es: [`pasado ${DAY_NAMES.es[i]}`, DAY_NAMES.es[i]] },
			label:   { en: `Last ${DAY_NAMES.en[i]}`, es: `Pasado ${DAY_NAMES.es[i]}` },
			resolve: () => lastWeekday(i),
		},
		{
			keys:    { en: [`next ${DAY_NAMES.en[i].toLowerCase()}`], es: [`próximo ${DAY_NAMES.es[i]}`, `proximo ${DAY_NAMES.es[i]}`] },
			label:   { en: `Next ${DAY_NAMES.en[i]}`, es: `Próximo ${DAY_NAMES.es[i]}` },
			resolve: () => nextWeekday(i),
		},
	]).flat();

	return { base, all: [...base, ...weekdays] };
}

const EXPRESSIONS = buildExpressions();

function detectLang(query) {
	const matches = lang => EXPRESSIONS.all.some(e =>
		e.keys[lang].some(k => k.startsWith(query) || k.split(" ").some(w => w.startsWith(query)))
	);
	const en = matches("en"), es = matches("es");
	if (en && !es) return "en";
	if (es && !en) return "es";
	return null;
}

function filterExpressions(query, fallbackLang) {
	const q = query.toLowerCase().trim();
	if (!q) return { expressions: EXPRESSIONS.base.slice(0, 3), lang: fallbackLang };
	const lang = detectLang(q) ?? fallbackLang;
	return {
		lang,
		expressions: EXPRESSIONS.all.filter(e =>
			e.keys[lang].some(k => k.startsWith(q) || k.split(" ").some(w => w.startsWith(q)))
		),
	};
}

function naturalDate(date, lang) {
	const d = date.getDate(), y = date.getFullYear(), mo = date.getMonth();
	if (lang === "es") return `${d} de ${MONTHS.es[mo]} de ${y}`;
	const suffix = [1,21,31].includes(d) ? "st" : [2,22].includes(d) ? "nd" : [3,23].includes(d) ? "rd" : "th";
	return `${MONTHS.en[mo]} ${d}${suffix}, ${y}`;
}

function applyFormat(date, fmt) {
	return fmt
		.replace("YYYY", date.getFullYear())
		.replace("MM",   String(date.getMonth() + 1).padStart(2, "0"))
		.replace("DD",   String(date.getDate()).padStart(2, "0"));
}

function getDailyNotesConfig(app) {
	try {
		const p = app.internalPlugins.getPluginById("daily-notes")?.instance;
		return { folder: p?.options?.folder?.trim() ?? "", format: p?.getFormat?.() ?? "YYYY-MM-DD" };
	} catch {
		return { folder: "", format: "YYYY-MM-DD" };
	}
}

function isAtSentenceStart(editor, pos) {
	const before = editor.getLine(pos.line).slice(0, pos.ch).trimEnd();
	return before === "" || /[.?!]$/.test(before);
}

function relativePath(from, to) {
	const f = from.split("/").slice(0, -1), t = to.split("/");
	let i = 0;
	while (i < f.length && i < t.length && f[i] === t[i]) i++;
	return [...Array(f.length - i).fill(".."), ...t.slice(i)].join("/") || to;
}

function buildLink(alias, filePath, fromPath, linkType, useMarkdown) {
	return (linkType === "markdown" || (linkType === "default" && useMarkdown))
		? `[${alias}](${relativePath(fromPath, filePath + ".md")})`
		: `[[${filePath}|${alias}]]`;
}

class CalendarModal extends Modal {
	constructor(app, lang, onSelect) {
		super(app);
		this.lang       = lang;
		this.onSelect   = onSelect;
		this.current    = new Date(today().getFullYear(), today().getMonth(), 1);
		this.focusedDay = today();
		this.focusMode  = "month";
	}

	onOpen() {
		this.titleEl.remove();
		this.contentEl.style.padding = "0";
		this.contentEl.setAttribute("tabindex", "-1");
		this.contentEl.focus();
		this.render();
		this.scope.register([], "ArrowLeft",  () => { this.handleKey("left");  return false; });
		this.scope.register([], "ArrowRight", () => { this.handleKey("right"); return false; });
		this.scope.register([], "ArrowUp",    () => { this.handleKey("up");    return false; });
		this.scope.register([], "ArrowDown",  () => { this.handleKey("down");  return false; });
		this.scope.register([], "Enter",      () => { this.handleKey("enter"); return false; });
		
	}

	onClose() { this.contentEl.empty(); }

	handleKey(key) {
		if (this.focusMode === "month") {
			if (key === "left")  { this.current.setMonth(this.current.getMonth() - 1); this.render(); }
			if (key === "right") { this.current.setMonth(this.current.getMonth() + 1); this.render(); }
			if (key === "down") { this.focusMode = "day"; this.focusedDay = new Date(this.current.getFullYear(), this.current.getMonth(), 1); this.render();  }
		} else {
			const delta = { left: -1, right: 1, up: -7, down: 7 };
			if (delta[key] !== undefined) {
				const candidate = shift(this.focusedDay, delta[key]);
				if (key === "up" && candidate < new Date(this.current.getFullYear(), this.current.getMonth(), 1)) {
					this.focusMode = "month";
					this.render();
					
				} else {
					this.focusedDay = candidate;
					this.syncMonth();
					this.render();
					
				}
			}
			if (key === "enter") { this.close(); this.onSelect(new Date(this.focusedDay)); }
		}
	}

	syncMonth() {
		this.current = new Date(this.focusedDay.getFullYear(), this.focusedDay.getMonth(), 1);
	}

	render() {
		const el     = this.contentEl;
		el.empty();

		const wrap   = el.createDiv({ cls: "jl-cal" });
		const year   = this.current.getFullYear();
		const month  = this.current.getMonth();
		const now    = today();
		const locale = this.lang === "es" ? "es" : "en";

		const raw   = this.current.toLocaleString(locale, { month: "long" });
		const label = raw.charAt(0).toUpperCase() + raw.slice(1) + " " + year;

		const header   = wrap.createDiv({ cls: "jl-cal-header" });
		const prev     = header.createEl("button", { cls: "jl-cal-nav", attr: { "aria-label": "Previous month", tabindex: "-1" } });
		prev.innerHTML = "&#8592;";
		prev.onclick   = () => { this.current.setMonth(month - 1); this.render();  };

		this.titleBtn  = header.createEl("button", { cls: "jl-cal-title" + (this.focusMode === "month" ? " is-focused" : ""), attr: { tabindex: "-1" }, text: label });
		this.titleBtn.onclick = () => { this.focusMode = this.focusMode === "month" ? "day" : "month"; this.render(); };

		const next     = header.createEl("button", { cls: "jl-cal-nav", attr: { "aria-label": "Next month", tabindex: "-1" } });
		next.innerHTML = "&#8594;";
		next.onclick   = () => { this.current.setMonth(month + 1); this.render();  };

		const grid = wrap.createDiv({ cls: "jl-cal-grid" });

		const dowLabels = this.lang === "es"
			? ["Lu","Ma","Mi","Ju","Vi","Sa","Do"]
			: ["Mo","Tu","We","Th","Fr","Sa","Su"];
		dowLabels.forEach(d => grid.createEl("span", { cls: "jl-cal-dow", text: d }));

		const firstDowSun = new Date(year, month, 1).getDay();
		const offset      = (firstDowSun + 6) % 7;
		const daysInMonth = new Date(year, month + 1, 0).getDate();
		const prevDays    = new Date(year, month, 0).getDate();

		this.focusedBtn = null;

		for (let cell = 0; cell < 42; cell++) {
			const dayNum = cell - offset + 1;
			let date, outside;

			if (dayNum < 1) {
				date    = new Date(year, month - 1, prevDays + dayNum);
				outside = true;
			} else if (dayNum > daysInMonth) {
				date    = new Date(year, month + 1, dayNum - daysInMonth);
				outside = true;
			} else {
				date    = new Date(year, month, dayNum);
				outside = false;
			}

			const btn = grid.createEl("button", { cls: "jl-cal-day", attr: { tabindex: "-1" }, text: String(date.getDate()) });
			if (outside) btn.addClass("is-outside");
			if (date.getTime() === now.getTime()) btn.addClass("is-today");
			if (this.focusMode === "day" && date.getTime() === this.focusedDay.getTime()) {
				this.focusedBtn = btn;
			btn.addClass("is-focused");
			}
			btn.onclick = () => { this.close(); this.onSelect(date); };
		}
	}
}

class FolderSuggest extends AbstractInputSuggest {
	constructor(app, inputEl) {
		super(app, inputEl);
		this.inputEl = inputEl;
	}

	getSuggestions(query) {
		const q = query.toLowerCase();
		return this.app.vault.getAllFolders()
			.filter(f => f.path.toLowerCase().includes(q))
			.sort((a, b) => a.path.localeCompare(b.path));
	}

	renderSuggestion(folder, el) { el.setText(folder.path || "/"); }

	selectSuggestion(folder) {
		this.inputEl.value = folder.path || "";
		this.inputEl.dispatchEvent(new Event("input"));
		this.close();
	}
}

class JournalSuggest extends EditorSuggest {
	constructor(app, plugin) {
		super(app);
		this.plugin = plugin;
	}

	onTrigger(cursor, editor) {
		const line = editor.getLine(cursor.line).slice(0, cursor.ch);
		const at   = line.lastIndexOf("@");
		if (at === -1) return null;
		const prev = line[at - 1];
		if (prev !== undefined && !/\s/.test(prev)) return null;
		return { start: { line: cursor.line, ch: at }, end: cursor, query: line.slice(at + 1) };
	}

	getSuggestions(context) {
		const lang = this.plugin.getActiveLang();
		const { expressions, lang: resolved } = filterExpressions(context.query, lang);
		const items = expressions.map(e => ({ expr: e, lang: resolved }));
		items.push({ expr: null, lang: resolved });
		return items;
	}

	renderSuggestion(item, el) {
		el.setText(item.expr
			? item.expr.label[item.lang]
			: item.lang === "es" ? "Elegir fecha…" : "Pick a date…"
		);
	}

	async selectSuggestion(item) {
		if (!this.context) return;
		const { editor, start, end } = this.context;

		if (!item.expr) {
			new CalendarModal(this.app, item.lang, date => {
				const cfg   = getDailyNotesConfig(this.app);
				const alias = this.plugin.settings.aliasFormat === "natural"
					? naturalDate(date, item.lang)
					: applyFormat(date, this.plugin.settings.formatOverride || cfg.format);
				this.insert(editor, start, end, date, alias);
			}).open();
			return;
		}

		const label = item.expr.label[item.lang];
		const alias = isAtSentenceStart(editor, start) ? label : label.charAt(0).toLowerCase() + label.slice(1);
		await this.insert(editor, start, end, item.expr.resolve(), alias);
	}

	async insert(editor, start, end, date, alias) {
		const { settings } = this.plugin;
		const cfg    = getDailyNotesConfig(this.app);
		const name   = applyFormat(date, settings.formatOverride || cfg.format);

		if (!settings.insertAsLink) {
			editor.replaceRange(alias, start, end);
			editor.setCursor({ line: start.line, ch: start.ch + alias.length });
			return;
		}

		const folder   = settings.folderOverride || cfg.folder;
		const filePath = [folder, name].filter(Boolean).join("/");
		const absPath  = normalizePath(filePath + ".md");
		if (!this.app.vault.getAbstractFileByPath(absPath))
			await this.app.vault.create(absPath, "");

		const fromPath    = this.app.workspace.getActiveFile()?.path ?? "";
		const useMarkdown = this.app.vault.getConfig("useMarkdownLinks") === true;
		const link = buildLink(alias, filePath, fromPath, settings.linkType, useMarkdown);

		editor.replaceRange(link, start, end);
		editor.setCursor({ line: start.line, ch: start.ch + link.length });
	}
}

const DEFAULT_SETTINGS = {
	lang:           "default",
	insertAsLink:   true,
	linkType:       "default",
	aliasFormat:    "formatted",
	folderOverride: "",
	formatOverride: "",
};

class Journalint extends Plugin {
	async onload() {
		await this.loadSettings();
		this.registerEditorSuggest(new JournalSuggest(this.app, this));
		this.addSettingTab(new SettingTab(this.app, this));
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings() { await this.saveData(this.settings); }

	getActiveLang() {
		if (this.settings.lang !== "default") return this.settings.lang;
		return (window.moment?.locale?.() ?? "en").startsWith("es") ? "es" : "en";
	}
}

class SettingTab extends PluginSettingTab {
	constructor(app, plugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display() {
		const { containerEl } = this;
		containerEl.empty();

		const cfg             = getDailyNotesConfig(this.app);
		const useMarkdown     = this.app.vault.getConfig("useMarkdownLinks") === true;
		const linkTypeCurrent = useMarkdown ? "Markdown" : "Wikilink";

		const linkToDailyNotes = e => { e.preventDefault(); this.app.setting.openTabById("daily-notes"); };
		const linkToFilesLinks = e => { e.preventDefault(); this.app.setting.openTabById("file"); };

		new Setting(containerEl)
			.setName("Language")
			.setDesc("Default language when no expression is typed. Auto-detected from input otherwise.")
			.addDropdown(d => d
				.addOption("default", "Obsidian default")
				.addOption("en", "English")
				.addOption("es", "Español")
				.setValue(this.plugin.settings.lang)
				.onChange(async v => { this.plugin.settings.lang = v; await this.plugin.saveSettings(); })
			);

		new Setting(containerEl)
			.setName("Insert as link")
			.setDesc("Inserts a link to the journal file. Disable for plain text.")
			.addToggle(t => t
				.setValue(this.plugin.settings.insertAsLink)
				.onChange(async v => { this.plugin.settings.insertAsLink = v; await this.plugin.saveSettings(); this.display(); })
			);

		new Setting(containerEl)
			.setName("Date alias format")
			.setDesc("Display format for dates picked from the calendar.")
			.addDropdown(d => d
				.addOption("natural",   "Natural  (e.g. November 17th, 2025)")
				.addOption("formatted", "Formatted  (e.g. 2025-11-17)")
				.setValue(this.plugin.settings.aliasFormat)
				.onChange(async v => { this.plugin.settings.aliasFormat = v; await this.plugin.saveSettings(); })
			);

		new Setting(containerEl)
			.setName("File name format")
			.setDesc(createFragment(f => {
				f.appendText(`Daily Notes is currently using "${cfg.format}". Leave empty to inherit. `);
				f.createEl("a", { text: "Daily Notes settings", href: "#" }).onclick = linkToDailyNotes;
			}))
			.addText(t => t
				.setPlaceholder(cfg.format)
				.setValue(this.plugin.settings.formatOverride)
				.onChange(async v => { this.plugin.settings.formatOverride = v.trim(); await this.plugin.saveSettings(); })
			);

		if (!this.plugin.settings.insertAsLink) return;

		new Setting(containerEl)
			.setName("Link type")
			.setDesc(createFragment(f => {
				f.appendText(`Link format for inserted dates. Obsidian is currently set to ${linkTypeCurrent}. `);
				f.createEl("a", { text: "Files & Links settings", href: "#" }).onclick = linkToFilesLinks;
			}))
			.addDropdown(d => d
				.addOption("default",  "Obsidian default")
				.addOption("wiki",     "Wikilink [[…]]")
				.addOption("markdown", "Markdown […](…)")
				.setValue(this.plugin.settings.linkType)
				.onChange(async v => { this.plugin.settings.linkType = v; await this.plugin.saveSettings(); })
			);

		new Setting(containerEl)
			.setName("Journal folder")
			.setDesc(createFragment(f => {
				f.appendText(`Folder where journal files are created. Daily Notes is currently using "${cfg.folder || "vault root"}". Leave empty to inherit. `);
				f.createEl("a", { text: "Daily Notes settings", href: "#" }).onclick = linkToDailyNotes;
			}))
			.addText(t => {
				t.setPlaceholder(cfg.folder || "vault root")
				 .setValue(this.plugin.settings.folderOverride)
				 .onChange(async v => { this.plugin.settings.folderOverride = v.trim(); await this.plugin.saveSettings(); });
				new FolderSuggest(this.app, t.inputEl);
			});
	}
}

module.exports = Journalint;
