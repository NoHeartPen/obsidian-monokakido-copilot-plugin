import { Modal, App, ButtonComponent, TextComponent, Setting, Notice, Platform, MarkdownView, TFile, normalizePath, type EditorPosition } from 'obsidian';
import { PLUGIN_SETTINGS } from '../main';
import { buildDictUrl } from './open-dict-utils';
import { writeToHistory } from './history-utils';
import { getRawCursorWord, analyzeCursorWord } from './analyze-word-utils';

const DICTIONARY_SHORTCUT_KEYS = '123456789';

interface DialogWordData {
	/**
	 * 查词时的上下文文本
	 */
	context: string;
	/**
	 * API 形态素分析结果（辞書形）
	 */
	searchWord: string;
	/**
	 * 光标在上下文文本中的位置索引
	 */
	cursorIndex: number;
	/**
	 * 光标附近的原始文本
	 */
	rawWord: string;
}

export function openDialog(app: App, data: DialogWordData) {
	const dialog = new SearchDialog(app, data);
	dialog.open();
	return dialog;
}

class SearchDialog extends Modal {
	data: DialogWordData;
	searchWord: string;
	candidates: (string | null)[];
	private readonly buttonMeasureCanvas: HTMLCanvasElement;

	/**
	 * 候选词按钮容器，用于动态渲染候选词按钮
	 */
	private candidateContainer!: HTMLElement;
	/**
	 * 搜索词输入框对象，用于监听用户输入
	 */
	private searchWordInput!: TextComponent;
	/**
	 * 辞典按钮容器，用于动态渲染多个辞典按钮
	 */
	private dictButtonContainer!: HTMLElement;
	/**
	 * 上下文文本输入框对象，用于监听光标移动
	 */
	private contextTextArea!: HTMLTextAreaElement;
	/**
	 * メモテキストエリア，用于记录用户输入的笔记
	 */
	private memoTextArea!: HTMLTextAreaElement;

	/**
	 * 记录上一次光标位置，用于判断光标是否移动
	*/
	private lastCursorPos: number = -1;
	/**
	 * 对话框打开前的编辑器状态，用于恢复原滚动位置
	 */
	private savedEditorState: {
		editor: import('obsidian').Editor;
		file: TFile | null;
		cursor: EditorPosition;
		anchor: EditorPosition;
		context: string;
		initialIndex: number;
		scroll: { top: number; left: number };
	} | null = null;
	/**
	 * 防抖定时器 ID，用于光标移动后延迟分析单词
	 */
	private cursorAnalysisTimer: number | null = null;
	private contextResizeObserver?: ResizeObserver;
	private initialAnalysisCancelled = false;

	constructor(app: App, data: DialogWordData) {
		super(app);
		this.modalEl.addClass('monokakido-search-dialog');
		// The global helper creates a detached canvas; adopt it into the modal document.
		this.buttonMeasureCanvas = this.modalEl.ownerDocument.adoptNode(createEl('canvas'));
		this.data = data;
		this.searchWord = data.searchWord;  // 默认选择第一个候选词（API 分析结果）
		this.candidates = this.buildCandidates(data);
		this.lastCursorPos = data.cursorIndex;
		if (Platform.isDesktopApp && Platform.isMacOS) {
			for (const key of DICTIONARY_SHORTCUT_KEYS) {
				this.scope.register(['Ctrl'], key, event => {
					if (event.isComposing || !this.dictButtonContainer) return;
					const button = this.dictButtonContainer.querySelector<HTMLButtonElement>(
						`button[aria-keyshortcuts="Control+${key}"]`,
					);
					if (!button) return;
					if (!event.repeat) {
						button.focus();
						button.click();
					}
					return false;
				});
			}
		}
		// 在 Modal.open() 改变焦点或唤起键盘之前保存位置。
		const view = this.app.workspace.getMostRecentLeaf()?.view;
		if (view instanceof MarkdownView) {
			this.savedEditorState = {
				editor: view.editor,
				file: view.file,
				cursor: view.editor.getCursor(),
				anchor: view.editor.getCursor('anchor'),
				context: data.context,
				initialIndex: data.cursorIndex,
				scroll: view.editor.getScrollInfo(),
			};
		}
	}

	/**
	 * 是否显示标签（移动端默认不显示，桌面端显示）
	 * @return {boolean} 如果显示标签返回 true，否则返回 false
	 */
	private showLabels(): boolean {
		return !PLUGIN_SETTINGS.compactDialogUI;
	}

	/**
	 * 判断当前是否为移动端
	 * @returns {boolean} 如果是移动端返回 true，否则返回 false
	 */
	private isMobile(): boolean {
		return Platform.isMobileApp;
	}

	/**
	 * 构建候选词列表（最多5个）
	 */
	private buildCandidates(data: DialogWordData): (string | null)[] {
		const c: (string | null)[] = [null, null, null, null, null];
		// API 分析结果
		if (data.searchWord) {
			c[0] = data.searchWord;
		}
		return c;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.empty();

		this.buildContextArea(contentEl);

		// 候选词按钮区域，
		this.buildCandidateButtons(contentEl);

		// 搜索词输入框，允许用户手动修改搜索词
		this.buildSearchWordInput(contentEl);

		// 辞典 URL 按钮区域，允许用户点击按钮直接打开辞典
		this.buildDictButtons(contentEl);

		// メモテキストエリア，用于记录用户输入的笔记
		this.buildMemoArea(contentEl);

		// 操作按钮区域 (添加到笔记 / 取消)
		this.buildActionButtons(contentEl);

		const area = this.contextTextArea;
		const { context, cursorIndex } = this.data;
		area.setSelectionRange(cursorIndex, cursorIndex);
		this.lastCursorPos = area.selectionStart;
		const win = area.ownerDocument.defaultView;
		if (this.isMobile() && win) {
			// Keep the editor's position visible while the phone keyboard is dismissed.
			this.modalEl.tabIndex = -1;
			this.modalEl.focus({ preventScroll: true });
			this.contextResizeObserver = new win.ResizeObserver(() => {
				if (area.isConnected && this.contextResizeObserver) this.scrollContextToCursorLine(true);
			});
			this.contextResizeObserver.observe(area);
			area.addEventListener('focus', () => {
				this.contextResizeObserver?.disconnect();
				this.contextResizeObserver = undefined;
				area.removeClass('monokakido-context-position');
			}, { once: true });
		} else if (!this.isMobile()) {
			area.focus({ preventScroll: true });
			win?.requestAnimationFrame(() => {
				if (!area.isConnected || area.value !== context
					|| area.selectionStart !== cursorIndex || area.selectionEnd !== cursorIndex) return;
				this.scrollContextToCursorLine(false);
			});
		}

		// Dialog 打开后的自动操作
		this.onDialogFirstOpened();
	}

	private scrollContextToCursorLine(showPosition: boolean) {
		const area = this.contextTextArea;
		area.scrollTop = 0;
		const cursor = area.selectionStart;
		if (!showPosition && (cursor === 0 || area.scrollHeight <= area.clientHeight)) return;

		const style = area.ownerDocument.defaultView?.getComputedStyle(area);
		if (!style || !area.parentElement || area.clientWidth === 0) return;

		// Measure the full text so wrapping on both sides of the cursor matches the textarea.
		const mirror = area.parentElement.createDiv({ cls: 'monokakido-context-measure' });
		try {
			const width = area.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
			mirror.style.width = `${width}px`;
			for (const property of [
				'font', 'line-height', 'letter-spacing', 'word-spacing', 'tab-size',
				'white-space', 'overflow-wrap', 'word-break', 'line-break', 'direction',
				'text-align', 'text-align-last', 'text-indent', 'text-transform',
			]) {
				mirror.style.setProperty(property, style.getPropertyValue(property));
			}
			const text = area.ownerDocument.createTextNode(
				area.value.endsWith('\n') ? area.value + '\u200b' : area.value,
			);
			mirror.append(text);

			const range = area.ownerDocument.createRange();
			range.setStart(text, 0);
			range.setEnd(text, 1);
			const firstLineTop = range.getBoundingClientRect().top;
			range.setEnd(text, Math.min(cursor + 1, text.length));
			range.setStart(text, cursor);
			const rect = range.getBoundingClientRect();
			if (showPosition) {
				const bounds = mirror.getBoundingClientRect();
				area.setCssProps({
					'--monokakido-position-x': `${rect.left - bounds.left + parseFloat(style.paddingLeft)}px`,
					'--monokakido-position-y': `${rect.top - bounds.top + parseFloat(style.paddingTop)}px`,
					'--monokakido-position-height': `${rect.height}px`,
				});
				area.addClass('monokakido-context-position');
			}
			area.scrollTop = Math.floor(rect.top - firstLineTop);
		} finally {
			mirror.remove();
		}
	}

	/**
	 *  上下文区域，记录查词时的上下文
	 */
	private buildContextArea(container: HTMLElement) {
		const lines = this.data.context.split('\n').length;
		// 控制 TextArea 的行数：移动端最多 4 行，桌面端最多 10 行，最少 4 行
		const maxRows = this.isMobile() ? 4 : 10;
		const rows = Math.min(Math.max(lines, 4), maxRows);

		const setting = new Setting(container)
			.setClass('monokakido-context-row')
			.addTextArea(ta => {
				ta.setValue(this.data.context)
					.setPlaceholder('何か入力してみましょう');
				ta.inputEl.readOnly = false;
				ta.inputEl.rows = rows;
				ta.inputEl.addClass('monokakido-full-width');
				ta.inputEl.addClass('monokakido-border-box');
				ta.inputEl.style.padding = this.isMobile() ? '6px 8px' : '8px';
				this.contextTextArea = ta.inputEl;
			});

		// 隐藏空的 infoEl，让 controlEl 填满整行宽度
		setting.infoEl.addClass('monokakido-hidden');
		setting.controlEl.addClass('monokakido-full-width');

		// 原生拖动光标也会改变选区，例如 iOS 上使用放大镜定位光标。
		const handleCursorMove = () => {
			const ta = this.contextTextArea;
			const newPos = ta.selectionStart;
			if (newPos !== this.lastCursorPos) {
				this.lastCursorPos = newPos;
				this.onCursorMove(ta.value, newPos);
			}
		};

		this.contextTextArea.addEventListener('input', () => {
			this.initialAnalysisCancelled = true;
			// 输入也会推进光标，先记录位置，避免随后的 selectionchange 触发查词。
			this.lastCursorPos = this.contextTextArea.selectionStart;
		});
		this.contextTextArea.addEventListener('selectionchange', handleCursorMove);
		this.contextTextArea.addEventListener('click', handleCursorMove);
		this.contextTextArea.addEventListener('keyup', (e: KeyboardEvent) => {
			// 仅导航键触发，避免每次输入都调用 API
			const navKeys = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
				'Home', 'End', 'PageUp', 'PageDown'];
			if (navKeys.includes(e.key)) {
				handleCursorMove();
			}
		});
	}

	/**
	 * 光标移动回调：防抖 300ms 后分析光标处的单词并更新候选词列表
	 */
	private onCursorMove(context: string, cursorIndex: number) {
		this.initialAnalysisCancelled = true;
		if (this.cursorAnalysisTimer) {
			this.modalEl.ownerDocument.defaultView?.clearTimeout(this.cursorAnalysisTimer);
		}
		this.cursorAnalysisTimer = this.modalEl.ownerDocument.defaultView?.setTimeout(() => {
			void (async () => {
				const rawWord = getRawCursorWord(context, cursorIndex);
				const analyzedWord = await analyzeCursorWord(context, cursorIndex);

				if (!analyzedWord) return;

				// 更新 data（仅刷新内部数据，不自动选中）
				this.data.context = context;
				this.data.cursorIndex = cursorIndex;
				this.data.searchWord = analyzedWord;
				this.data.rawWord = rawWord;

				// 仅更新候选词按钮，等用户主动点击后才填入搜索框/更新词典
				this.candidates = this.buildCandidates(this.data);
				this.renderCandidates();
			})().catch(error => console.error('Cursor analysis failed:', error));
		}, 300) ?? null;
	}

	/**
	 * 候选词按钮区域
	 */
	private buildCandidateButtons(container: HTMLElement) {
		const setting = new Setting(container)
			.setClass('monokakido-candidate-row')
			.setName(this.showLabels() ? 'もしかして：' : '');
		if (!this.showLabels()) {
			setting.infoEl.addClass('monokakido-hidden');
		}
		if (this.isMobile()) {
			setting.controlEl.addClass('monokakido-full-width');
		}
		this.candidateContainer = setting.controlEl.createDiv({ cls: 'monokakido-candidates' });
		this.renderCandidates();
	}

	/**
	 * 渲染候选词按钮
	 * 每次候选词变更时重建所有按钮以更新高亮状态
	 */
	private renderCandidates() {
		this.candidateContainer.empty();
		// 移动端使用更紧凑的布局
		this.candidateContainer.addClass('monokakido-flex');
		this.candidateContainer.addClass('monokakido-wrap');
		if (this.isMobile()) this.candidateContainer.addClass('monokakido-candidates-mobile');

		this.candidates.forEach((candidate) => {
			if (candidate === null) return;
			const isActive = candidate === this.searchWord;
			const btn = new ButtonComponent(this.candidateContainer)
				.onClick(() => {
					this.selectCandidate(candidate);
				});

			if (isActive) {
				btn.setCta();
			}

			btn.buttonEl.createSpan({ text: candidate, cls: 'monokakido-candidate-label' });
		});
	}

	/**
	 * 移动端按钮按文字内容计算所需宽度，避免同一行按钮被均分撑宽
	 */
	private applyMobileButtonContentWidth(btn: ButtonComponent) {
		const el = btn.buttonEl;
		const computed = el.ownerDocument.defaultView?.getComputedStyle(el);
		const context = this.buttonMeasureCanvas.getContext('2d');
		if (!computed) return;

		el.addClass('monokakido-center');
		el.addClass('monokakido-nowrap');

		if (!context) {
			el.addClass('monokakido-content-width');
			return;
		}

		context.font = computed.font;
		const text = el.textContent ?? '';
		const textWidth = context.measureText(text).width;
		const horizontalPadding = parseFloat(computed.paddingLeft) + parseFloat(computed.paddingRight);
		const horizontalBorder = parseFloat(computed.borderLeftWidth) + parseFloat(computed.borderRightWidth);
		const requiredWidth = Math.ceil(textWidth + horizontalPadding + horizontalBorder + 2);

		el.style.flex = `0 0 ${requiredWidth}px`;
		el.addClass('monokakido-max-width');
	}

	/**
	 * 搜索词输入框
	 */
	private buildSearchWordInput(container: HTMLElement) {
		const setting = new Setting(container)
			.setName(this.showLabels() ? '検索語：' : '')
			.addText(tc => {

				this.searchWordInput = tc;
				tc.setValue(this.searchWord)

					.setPlaceholder('検索語を入力してください')
					.onChange(value => {
						this.initialAnalysisCancelled = true;
						this.searchWord = value;
						this.renderDictButtons();
					});
				tc.inputEl.addClass('monokakido-full-width');

			});
		if (!this.showLabels()) {
			setting.infoEl.addClass('monokakido-hidden');
		}
		if (this.isMobile()) {
			setting.controlEl.addClass('monokakido-full-width');
		}
	}

	/**
	 * 辞典 URL 按钮区域
	 */
	private buildDictButtons(container: HTMLElement) {
		const setting = new Setting(container)
			.setName(this.showLabels() ? '辞書を引く：' : '');
		// 移动端按钮换行显示，桌面端按钮在一行显示
		setting.controlEl.addClass('monokakido-wrap');
		setting.controlEl.addClass('monokakido-min-width');
		if (!this.showLabels()) {
			setting.infoEl.addClass('monokakido-hidden');
		}
		if (this.isMobile()) {
			setting.controlEl.addClass('monokakido-full-width');
		}
		this.dictButtonContainer = setting.controlEl.createDiv();
		this.dictButtonContainer.addClass('monokakido-full-width');
		this.dictButtonContainer.addClass('monokakido-min-width');
		this.renderDictButtons();
	}

	/**
	 * 根据当前 searchWord 渲染辞典按钮
	 * 第一个按钮: デフォルトの辞書（使用 PLUGIN_SETTINGS.dictURL）
	 * 后续按钮: 用户自定义的 dialogDictCategories
	 */
	private renderDictButtons() {
		this.dictButtonContainer.empty();
		this.dictButtonContainer.addClass('monokakido-flex');
		this.dictButtonContainer.addClass('monokakido-wrap');
		this.dictButtonContainer.style.gap = this.isMobile() ? '4px' : '6px';
		// 辞典按钮统一右对齐，便于移动端单手（右手）操作
		this.dictButtonContainer.addClass('monokakido-align-end');

		if (!this.searchWord) {
			this.dictButtonContainer.createSpan({ text: '検索語がありません' });
			return;
		}

		const dictionaries = [
			{ label: 'デフォルト', url: PLUGIN_SETTINGS.dictURL },
			...PLUGIN_SETTINGS.dialogDictCategories,
		];
		dictionaries.forEach(({ label, url: urlTemplate }, index) => {
			const url = buildDictUrl(this.searchWord, urlTemplate);
			const key = DICTIONARY_SHORTCUT_KEYS[index];
			const btn = new ButtonComponent(this.dictButtonContainer)
				.setButtonText(label)
				.onClick(() => {
					this.modalEl.ownerDocument.defaultView?.open(url, '_blank');
				});

			if (index === 0) btn.setCta();
			if (Platform.isDesktopApp && Platform.isMacOS && key !== undefined) {
				btn.setTooltip(`⌃${key} で開く`);
				btn.buttonEl.setAttribute('aria-keyshortcuts', `Control+${key}`);
			}
			if (this.isMobile()) {
				this.applyMobileButtonContentWidth(btn);
			} else {
				// 桌面端: 按钮宽度按内容自适应，不撑开
				btn.buttonEl.addClass('monokakido-content-width');
			}
		});
	}

	/**
	 * メモテキストエリア，用于记录用户输入的笔记
	 * 由于 iOS 移动端点击后该控件，输入法弹起会遮挡该控件，
	 * 故在移动端隐藏该控件，同时新增一个「メモ」按钮，
	 * 点击后写入历史记录并在新 tab 打开历史文件并定位到最后一个「メモ：」行
	 */
	private buildMemoArea(container: HTMLElement) {
		if (this.isMobile()) return;
		const setting = new Setting(container)
			.addTextArea(ta => {
				ta.setPlaceholder('ここで何かをメモしましょう');
				ta.inputEl.rows = 3;
				ta.inputEl.addClass('monokakido-full-width');
				ta.inputEl.addClass('monokakido-border-box');
				ta.inputEl.style.padding = this.isMobile() ? '6px 8px' : '8px';
				this.memoTextArea = ta.inputEl;
			});

		// 隐藏空的 infoEl，让 controlEl 填满整行宽度
		setting.infoEl.addClass('monokakido-hidden');
		setting.controlEl.addClass('monokakido-full-width');
	}

	/**
	 * 操作按钮（添加到笔记 / 取消）
	 * 移动端额外增加「メモ」按钮：写入记录后在新 tab 打开历史文件并定位到 メモ：行
	 */
	private buildActionButtons(container: HTMLElement) {
		const btnContainer = container.createDiv();
		btnContainer.addClass('monokakido-flex');
		btnContainer.style.gap = this.isMobile() ? '6px' : '8px';
		btnContainer.addClass('monokakido-align-end');
		btnContainer.style.marginTop = this.isMobile() ? '8px' : '16px';

		// 暂时无法修复输入法遮挡「メモ」文本域的问题，所以
		if (this.isMobile()) {
			new ButtonComponent(btnContainer)
				.setButtonText('メモ')
				.onClick(() => {
					void this.addToNotesAndOpenMemo().catch(error => console.error('Saving memo failed:', error));
				});
		}

		new ButtonComponent(btnContainer)
			.setButtonText('確認')
			.setCta()
			.onClick(() => {
				void this.addToNotes().catch(error => console.error('Saving notes failed:', error));
			});

		new ButtonComponent(btnContainer)
			.setButtonText('キャンセル')
			.onClick(() => {
				this.close();
			});
	}

	/**
	 * 选择一个候选词，更新搜索词输入框和辞典按钮
	 */
	private selectCandidate(word: string) {
		this.searchWord = word;
		// 更新搜索词输入框
		this.searchWordInput.setValue(word);
		// 更新辞典按钮
		this.renderDictButtons();
		// 重新渲染候选词按钮以更新高亮
		this.renderCandidates();
		// 手动点击候选词时自动触发第一个（默认）辞典按钮
		this.modalEl.ownerDocument.defaultView?.open(buildDictUrl(this.searchWord), '_blank');
	}

	setInitialAnalysisResult(word: string) {
		if (this.initialAnalysisCancelled) return;
		this.data.searchWord = word;
		this.searchWord = word;
		this.candidates = this.buildCandidates(this.data);
		this.searchWordInput.setValue(word);
		this.renderCandidates();
		this.renderDictButtons();
		this.onDialogFirstOpened();
	}

	onClose() {
		this.initialAnalysisCancelled = true;
		this.contextResizeObserver?.disconnect();
		this.contextResizeObserver = undefined;
		if (this.cursorAnalysisTimer) {
			this.modalEl.ownerDocument.defaultView?.clearTimeout(this.cursorAnalysisTimer);
			this.cursorAnalysisTimer = null;
		}

		const saved = this.savedEditorState;
		this.savedEditorState = null;
		if (!saved) return;
		const { editor } = saved;
		const stillAtSource = () => {
			const view = this.app.workspace.getMostRecentLeaf()?.view;
			if (!(view instanceof MarkdownView)
				|| view.file !== saved.file || view.editor !== editor) return false;
			const cursor = editor.getCursor();
			const anchor = editor.getCursor('anchor');
			return cursor.line === saved.cursor.line && cursor.ch === saved.cursor.ch
				&& anchor.line === saved.anchor.line && anchor.ch === saved.anchor.ch;
		};
		if (!stillAtSource()) return;

		const area = this.contextTextArea;
		const index = area.selectionDirection === 'backward' ? area.selectionStart : area.selectionEnd;
		if (index !== saved.initialIndex && area.value === saved.context) {
			const selection = editor.getSelection();
			if ((selection || editor.getLine(saved.cursor.line)) === saved.context) {
				const start = selection ? editor.getCursor('from') : { line: saved.cursor.line, ch: 0 };
				const target = editor.offsetToPos(editor.posToOffset(start) + index);
				editor.setCursor(target);
				editor.scrollIntoView({ from: target, to: target });
				return;
			}
		}
		if (this.isMobile()) {
			this.modalEl.ownerDocument.defaultView?.setTimeout(() => {
				if (stillAtSource()) editor.scrollTo(saved.scroll.left, saved.scroll.top);
			}, 350);
		}
	}

	/**
	 * 将当前搜索词和メモ写入笔记（桌面端：带 memo textarea；移动端：memo 为空）
	 */
	private async addToNotes() {
		if (!this.searchWord) {
			new Notice('検索語がありません、メモに追加できません');
			return;
		}
		const memo = this.memoTextArea?.value?.trim() ?? '';
		try {
			await writeToHistory(this.app, PLUGIN_SETTINGS.historyFilePath, this.contextTextArea.value, this.searchWord, memo);
			new Notice(`"${this.searchWord}" をメモに追加しました`);
			this.close();
		} catch (e) {
			new Notice(`保存に失敗しました: ${e instanceof Error ? e.message : String(e)}`);
		}
	}

	/**
	 * 移动端「メモ」按钮：写入历史记录（空 memo）后，在新 tab 打开历史文件并定位到最后一个 メモ：行
	 */
	private async addToNotesAndOpenMemo() {
		if (!this.searchWord) {
			new Notice('検索語がありません');
			return;
		}
		try {
			await writeToHistory(this.app, PLUGIN_SETTINGS.historyFilePath, this.contextTextArea.value, this.searchWord, '');
			this.close();
			await this.openHistoryAtMemoLine();
		} catch (e) {
			new Notice(`エラー: ${e instanceof Error ? e.message : String(e)}`);
		}
	}

	/**
	 * 在新 tab 打开历史文件，定位到最后一个「メモ：」行并将光标置于其后
	 */
	private async openHistoryAtMemoLine() {
		const filePath = normalizePath(PLUGIN_SETTINGS.historyFilePath);
		const file = this.app.vault.getAbstractFileByPath(filePath);
		if (!(file instanceof TFile)) return;

		// 在新 tab 打开，不影响用户当前正在查看的内容
		const leaf = this.app.workspace.getLeaf('tab');
		await leaf.openFile(file);

		const view = leaf.view;
		if (!(view instanceof MarkdownView)) return;

		const editor = view.editor;
		const lines = editor.getValue().split('\n');

		// 从末尾向前找最后一个「メモ：」行
		for (let i = lines.length - 1; i >= 0; i--) {
			const col = lines[i].indexOf('メモ：');
			if (col !== -1) {
				const ch = col + 'メモ：'.length;
				editor.setCursor({ line: i, ch });
				editor.scrollIntoView({ from: { line: i, ch: 0 }, to: { line: i, ch } }, true);
				break;
			}
		}
	}

	/**
	 * Dialog 打开后，自动打开第一个候选词对应的辞典 URL
	 */
	private onDialogFirstOpened() {
		if (this.searchWord) {
			const dictUrl = buildDictUrl(this.searchWord);
			this.modalEl.ownerDocument.defaultView?.open(dictUrl, '_blank');
		}
	}
}
