import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { loadUtility, replaceGlobal } from './helpers/load-utility.mjs';

const { openDialog, boundary, Platform, MarkdownView } = await loadUtility('dialog-mode-utils');

function createDialog(t, view, context = 'hello world', cursorIndex = 1, isDesktop = true) {
	t.mock.property(Platform, 'isMobileApp', !isDesktop);
	const callbacks = [];
	const ownerWindow = {
		setTimeout: t.mock.fn((callback, delay) => { callbacks.push({ callback, delay }); return callbacks.length; }),
		clearTimeout: t.mock.fn(),
	};
	const ownerDocument = {
		defaultView: ownerWindow,
		createEl: t.mock.fn(() => {
			throw new Error('HierarchyRequestError: only one element on document allowed');
		}),
		createElement: t.mock.fn(() => { throw new Error('Use the detached DOM helper'); }),
		adoptNode: t.mock.fn(node => { node.ownerDocument = ownerDocument; return node; }),
	};
	replaceGlobal(t, 'createEl', t.mock.fn(tag => ({ tagName: tag.toUpperCase(), ownerDocument: {}, parentNode: null })));
	const modalScope = { register: t.mock.fn() };
	const app = { modalScope, workspace: { containerEl: { ownerDocument }, getMostRecentLeaf: () => ({ view }) } };
	openDialog(app, { context, cursorIndex, searchWord: 'hello', rawWord: 'hello' });
	const dialog = boundary.lastDialog;
	t.mock.method(dialog, 'renderCandidates', () => {});
	return { dialog, callbacks, ownerWindow, ownerDocument, modalScope };
}

test('macOS dialog shortcuts focus and activate the currently rendered dictionary buttons', t => {
	t.mock.property(Platform, 'isDesktopApp', true);
	t.mock.property(Platform, 'isMacOS', true);
	const { dialog, modalScope } = createDialog(t);
	const shortcuts = modalScope.register.mock.calls.map(call => call.arguments);
	assert.deepEqual(shortcuts.map(([modifiers, key]) => [modifiers, key]),
		Array.from('123456789', key => [['Ctrl'], key]));

	const focusDictionary = shortcuts[1][2];
	let button = { focus: t.mock.fn(), click: t.mock.fn() };
	const firstButton = button;
	dialog.dictButtonContainer = {
		querySelector(selector) {
			assert.equal(selector, 'button[aria-keyshortcuts="Control+2"]');
			return button;
		},
	};
	assert.equal(focusDictionary({ isComposing: true }), undefined);
	assert.equal(focusDictionary({ repeat: true }), false);
	assert.equal(firstButton.focus.mock.callCount(), 0);
	assert.equal(firstButton.click.mock.callCount(), 0);
	assert.equal(focusDictionary({}), false);
	assert.equal(firstButton.focus.mock.callCount(), 1);
	assert.equal(firstButton.click.mock.callCount(), 1);
	button = { focus: t.mock.fn(), click: t.mock.fn() };
	assert.equal(focusDictionary({}), false);
	assert.equal(button.focus.mock.callCount(), 1);
	assert.equal(button.click.mock.callCount(), 1);
	assert.equal(firstButton.focus.mock.callCount(), 1);
	assert.equal(firstButton.click.mock.callCount(), 1);
	button = null;
	assert.equal(focusDictionary({}), undefined);
});

test('mobile dialogs do not register dictionary shortcuts', t => {
	t.mock.property(Platform, 'isDesktopApp', false);
	t.mock.property(Platform, 'isMacOS', false);
	const { modalScope } = createDialog(t, undefined, 'hello', 0, false);
	assert.equal(modalScope.register.mock.callCount(), 0);
});

test('closing before analysis finishes maps the active end into a multiline editor selection', t => {
	const view = new MarkdownView();
	const from = { line: 1, ch: 2 };
	const head = { line: 2, ch: 3 };
	const context = '日本\n🍞屋';
	view.editor = {
		getCursor: side => side === 'anchor' || side === 'from' ? from : head,
		getScrollInfo: () => ({ left: 0, top: 0 }),
		getSelection: () => context,
		posToOffset: pos => { assert.deepEqual(pos, from); return 9; },
		offsetToPos: offset => { assert.equal(offset, 14); return { line: 2, ch: 2 }; },
		setCursor: t.mock.fn(), scrollIntoView: t.mock.fn(),
	};
	const { dialog, callbacks } = createDialog(t, view, context, 0);
	Platform.isMobileApp = true;
	dialog.contextTextArea = { value: context, selectionStart: 5, selectionEnd: 6, selectionDirection: 'backward' };
	dialog.onClose();
	assert.deepEqual(view.editor.setCursor.mock.calls[0].arguments, [{ line: 2, ch: 2 }]);
	assert.equal(view.editor.scrollIntoView.mock.callCount(), 1);
	assert.equal(callbacks.length, 0);
});

for (const scenario of ['moved', 'unchanged', 'edited context', 'edited source', 'switched file']) {
	test(`returning to the source line: ${scenario}`, t => {
		const view = new MarkdownView();
		view.file = {};
		view.editor = {
			getCursor: () => ({ line: 4, ch: 1 }),
			getScrollInfo: () => ({ left: 0, top: 0 }),
			getSelection: () => '',
			getLine: () => scenario === 'edited source' ? 'changed' : 'hello world',
			posToOffset: pos => { assert.deepEqual(pos, { line: 4, ch: 0 }); return 12; },
			offsetToPos: offset => ({ line: 4, ch: offset - 12 }),
			setCursor: t.mock.fn(), scrollIntoView: t.mock.fn(),
		};
		const { dialog } = createDialog(t, view);
		const index = scenario === 'unchanged' ? 1 : 8;
		dialog.contextTextArea = { value: scenario === 'edited context' ? 'changed' : 'hello world',
			selectionStart: index, selectionEnd: index };
		if (scenario === 'switched file') view.file = {};
		dialog.onClose();
		assert.deepEqual(view.editor.setCursor.mock.calls.map(call => call.arguments),
			scenario === 'moved' ? [[{ line: 4, ch: 8 }]] : []);
	});
}

test('cursor debounce and cancellation use the modal owning window', async t => {
	const { dialog, callbacks, ownerWindow } = createDialog(t);
	dialog.onCursorMove('hello world', 2);
	dialog.onCursorMove('hello world', 8);
	assert.equal(callbacks[1].delay, 300);
	assert.deepEqual(ownerWindow.clearTimeout.mock.calls[0].arguments, [1]);
	callbacks[1].callback();
	await setImmediate();
	assert.deepEqual(dialog.candidates, ['world', null, null, null, null]);
	assert.equal(dialog.renderCandidates.mock.callCount(), 1);
	assert.equal(dialog.searchWord, 'hello');
});

for (const [method, editedContext] of [['addToNotes', 'edited text'], ['addToNotesAndOpenMemo', '']]) {
	test(`${method} saves the current context before pending analysis runs`, async t => {
		const { dialog, callbacks } = createDialog(t);
		const create = t.mock.fn(async () => {});
		dialog.app.workspace.getActiveFile = () => ({ path: 'source.md' });
		dialog.app.fileManager = { generateMarkdownLink: () => '[[source]]' };
		dialog.app.vault = { getAbstractFileByPath: () => null, create };
		dialog.close = t.mock.fn();
		dialog.onCursorMove('hello world', 8);
		dialog.contextTextArea = { value: editedContext };

		await dialog[method]();

		assert.equal(callbacks.length, 1);
		assert.deepEqual(create.mock.calls.map(call => call.arguments), [
			['history.md', `\n> ${editedContext} [[source]]\n> hello\n> メモ：\n`],
		]);
		assert.equal(dialog.close.mock.callCount(), 1);
	});
}

test('closing the dialog clears analysis on its owning window', t => {
	const { dialog, ownerWindow } = createDialog(t);
	dialog.onCursorMove('hello world', 8);
	dialog.onClose();
	assert.deepEqual(ownerWindow.clearTimeout.mock.calls[0].arguments, [1]);
	assert.equal(dialog.cursorAnalysisTimer, null);
});

test('cursor analysis rejection is handled by the debounce callback', async t => {
	const { dialog, callbacks } = createDialog(t);
	const error = new Error('candidate rendering failed');
	t.mock.method(dialog, 'renderCandidates', () => { throw error; });
	const errors = t.mock.method(console, 'error', () => {});
	dialog.onCursorMove('hello world', 8);
	callbacks[0].callback();
	await setImmediate();
	assert.equal(errors.mock.calls[0].arguments[1], error);
	assert.equal(dialog.renderCandidates.mock.callCount(), 1);
});

test('opening the dialog creates a detached measurement canvas in its owning document', t => {
	const { dialog, ownerDocument } = createDialog(t);
	assert.equal(ownerDocument.createEl.mock.callCount(), 0);
	assert.equal(ownerDocument.createElement.mock.callCount(), 0);
	assert.equal(ownerDocument.adoptNode.mock.callCount(), 1);
	assert.equal(dialog.buttonMeasureCanvas.tagName, 'CANVAS');
	assert.equal(dialog.buttonMeasureCanvas.ownerDocument, ownerDocument);
	assert.equal(dialog.buttonMeasureCanvas.parentNode, null);
});

test('initial analysis fills the open dialog and opens the dictionary once', t => {
	const { dialog, ownerWindow } = createDialog(t);
	dialog.searchWord = '';
	dialog.searchWordInput = { setValue: t.mock.fn() };
	t.mock.method(dialog, 'renderDictButtons', () => {});
	ownerWindow.open = t.mock.fn();
	dialog.setInitialAnalysisResult('world');
	assert.equal(dialog.searchWord, 'world');
	assert.deepEqual(dialog.candidates, ['world', null, null, null, null]);
	assert.deepEqual(dialog.searchWordInput.setValue.mock.calls[0].arguments, ['world']);
	assert.equal(dialog.renderDictButtons.mock.callCount(), 1);
	assert.deepEqual(ownerWindow.open.mock.calls[0].arguments, ['mkdictionaries:///?text=world', '_blank']);
});

for (const action of ['close', 'move cursor']) {
	test(`initial analysis is ignored after ${action}`, t => {
		const { dialog, ownerWindow } = createDialog(t);
		ownerWindow.open = t.mock.fn();
		if (action === 'close') dialog.onClose();
		else dialog.onCursorMove('hello world', 8);
		dialog.setInitialAnalysisResult('world');
		assert.equal(dialog.searchWord, 'hello');
		assert.equal(dialog.renderCandidates.mock.callCount(), 0);
		assert.equal(ownerWindow.open.mock.callCount(), 0);
	});
}
