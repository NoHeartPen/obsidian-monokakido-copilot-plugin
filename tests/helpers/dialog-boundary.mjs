import { boundary } from './boundaries.mjs';

export function openDialog(app, data) {
	boundary.dialog = { app, data };
	return { setInitialAnalysisResult(word) { data.searchWord = word; } };
}
