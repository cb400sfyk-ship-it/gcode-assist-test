import * as vscode from 'vscode';

export class FingerprintProvider implements vscode.TreeDataProvider<LanguageScoreItem> {
    private _onDidChangeTreeData: vscode.EventEmitter<LanguageScoreItem | undefined | void> = new vscode.EventEmitter<LanguageScoreItem | undefined | void>();
    readonly onDidChangeTreeData: vscode.Event<LanguageScoreItem | undefined | void> = this._onDidChangeTreeData.event;

    private scores: { langId: string, score: number }[] = [];
    private currentDocumentUri: vscode.Uri | undefined;

    constructor() {}

    refresh(scores: { langId: string, score: number }[], uri: vscode.Uri | undefined): void {
        this.scores = scores;
        this.currentDocumentUri = uri;
        this._onDidChangeTreeData.fire();
    }

    getTreeItem(element: LanguageScoreItem): vscode.TreeItem {
        return element;
    }

    getChildren(element?: LanguageScoreItem): Thenable<LanguageScoreItem[]> {
        if (element) {
            return Promise.resolve([]);
        }

        if (this.scores.length === 0) {
            return Promise.resolve([new LanguageScoreItem('No matches found', 0, false, undefined)]);
        }

        const items = this.scores.map(s => {
            const matchPercentage = Math.round(s.score * 100);
            return new LanguageScoreItem(
                s.langId,
                matchPercentage,
                true,
                this.currentDocumentUri
            );
        });

        return Promise.resolve(items);
    }
}

export class LanguageScoreItem extends vscode.TreeItem {
    constructor(
        public readonly langId: string,
        public readonly scorePercentage: number,
        public readonly isClickable: boolean,
        public readonly uri: vscode.Uri | undefined
    ) {
        super(isClickable ? `${langId}` : langId, vscode.TreeItemCollapsibleState.None);
        
        if (isClickable) {
            this.description = `${scorePercentage}% Match`;
            this.tooltip = `Click to apply ${langId} mode`;
            this.iconPath = new vscode.ThemeIcon('symbol-event');
            if (uri) {
                this.command = {
                    command: 'gcode-fingerprint-engine.applyLanguage',
                    title: 'Apply Language',
                    arguments: [uri, langId]
                };
            }
        } else {
            this.tooltip = 'No fingerprint data found for this document';
            this.iconPath = new vscode.ThemeIcon('info');
        }
    }
}
