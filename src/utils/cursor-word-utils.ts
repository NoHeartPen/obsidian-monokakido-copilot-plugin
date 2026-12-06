import { App, MarkdownView, Notice, Platform } from 'obsidian';
import { debugLog, PLUGIN_SETTINGS } from '../main';
import { openDictUrl, write2ClipBoard } from './open-dict-utils';
import { analyzeCursorWord, getRawCursorWord } from './analyze-word-utils';
import { writeToHistory } from './history-utils';
import { openDialog } from './dialog-mode-utils';

/**
 * 用于跟踪正在进行的搜索，防止重复搜索
 */
const pendingSearches = new WeakSet<App>();

/**
 * 搜索光标附近的单词
 */
export async function searchWordAtCursor(app: App) {
    if (pendingSearches.has(app)) return;
    pendingSearches.add(app);
    new Notice('分析中、少々お待ちください。');
    try {
        const cursorWord = await getCursorWord(app);
        if (!cursorWord) {
            return;
        }
        await doSearch(cursorWord);
    } catch (error) {
        console.error('Error getting cursor word:', error);
    } finally {
        pendingSearches.delete(app);
    }
}

/**
 * 在 Dialog 模式中搜索光标附近的单词
 */
export async function searchWordAtCursorInDialog(app: App) {
    // 防止重复搜索
    if (pendingSearches.has(app)) return;
    pendingSearches.add(app);
    try {
        const result = getContextAndIndex(app);
        if (!result?.context) {
            new Notice("あれ？何も入力されていないのよ");
            return;
        }
        const { context, cursorIndex } = result;
        const rawWord = getRawCursorWord(context, cursorIndex);
        const dialog = openDialog(app, { context, searchWord: '', cursorIndex, rawWord });
        new Notice('分析中、少々お待ちください。');

        const word = await analyzeCursorWord(context, cursorIndex);
        if (word) dialog.setInitialAnalysisResult(word);
    } catch (error) {
        console.error('Error getting cursor word:', error);
    } finally {
        pendingSearches.delete(app);
    }
}


/**
 * 执行搜索动作
 * @param word 推导的辞书形
 */
export async function doSearch(word: string) {
    new Notice(`物書堂で「${word}」を引きました`);
    if (Platform.isMobileApp) {
        // 在移动设备上总是通过 URL 自动打开
        PLUGIN_SETTINGS.searchByOpenUrl = true;
    }

    if (PLUGIN_SETTINGS.searchByOpenUrl === true) {
        openDictUrl(word);
    } else {
        await write2ClipBoard(word);
    }
}


/**
 * 获取光标所在行的上下文和索引，如果当前无有效 Markdown 编辑器视图，则返回 null。
 * @returns {object|null} 返回一个对象，包含以下属性：
 *  - context {string} 当前光标所在行的文本内容
 *  - cursorIndex {number} 当前光标在该行内的字符索引（从0开始）
 */
export function getContextAndIndex(app: App): { context: string; cursorIndex: number; } | null {
    const view = app.workspace.getActiveViewOfType(MarkdownView);
    if (!view) {
        console.error('No active MarkdownView found.');
        return null;
    }
    const editor = view.editor;
    /**
     * 用户想查单词所在的上下文，用于形态素分析
     */
    let context = "";
    /**
     * 光标在上下文中的位置，用于计算形态素分析结果中最靠近光标的结果
     */
    let cursorIndex = 0;
    const selection = editor.getSelection();
    if (selection === "") {
        // 如果用户没有选中文字，那么获取光标所在行的所有文本作为上下文
        const cursor = editor.getCursor();
        context = editor.getLine(cursor.line);
        cursorIndex = cursor.ch;
    } else {
        context = selection;
        cursorIndex = 0;
    }
    return { context, cursorIndex };
}


/**
 * 通过上下文和光标索引获取光标附近的单词的辞书形
 * 并将上下文和单词保存到历史记录
 */
export async function getCursorWord(app: App): Promise<string | undefined> {
    const result = getContextAndIndex(app);
    const context = result?.context ?? "";

    if (!context) {
        // 如果没有获取到上下文，则返回 undefined
        new Notice("あれ？何も入力されていないのよ");
        return;
    }

    const cursorIndex = result?.cursorIndex ?? 0;
    debugLog(`context: ${context}, cursorIndex: ${cursorIndex}`);
    const word = await analyzeCursorWord(context, cursorIndex);
    debugLog(`cursorWord: ${word}`);
    if (word !== undefined) {
        await writeToHistory(app, PLUGIN_SETTINGS.historyFilePath, context, word);
    }
    return word;
}
