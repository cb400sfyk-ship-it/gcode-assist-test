import * as vscode from 'vscode';
import type { StateProfile } from '../extension';

export class DataManagementProvider implements vscode.TreeDataProvider<KnownLanguageItem> {
    private _onDidChangeTreeData: vscode.EventEmitter<KnownLanguageItem | undefined | void> = new vscode.EventEmitter<KnownLanguageItem | undefined | void>();
    readonly onDidChangeTreeData: vscode.Event<KnownLanguageItem | undefined | void> = this._onDidChangeTreeData.event;

    constructor(private context: vscode.ExtensionContext) {}

    refresh(): void {
        this._onDidChangeTreeData.fire();
    }

    getTreeItem(element: KnownLanguageItem): vscode.TreeItem {
        return element;
    }

    getChildren(element?: KnownLanguageItem): Thenable<KnownLanguageItem[]> {
        if (element) {
            return Promise.resolve([]);
        }

        const knownLanguages = this.context.globalState.get<string[]>('known_languages') || [];

        if (knownLanguages.length === 0) {
            return Promise.resolve([new KnownLanguageItem('No learning data found', 0, 0, false)]);
        }

        const items = knownLanguages.map(langId => {
            const raw = this.context.globalState.get<unknown>(`profile_${langId}`);
            let fpCount = 0;
            let docCount = 0;

            if (raw) {
                if (Array.isArray(raw)) {
                    // 旧形式 (string[]) のまま読み込まれた場合
                    fpCount = raw.length;
                    docCount = 0; // 過去データは不明
                } else {
                    // 新形式 (StateProfile)
                    const profile = raw as StateProfile;
                    fpCount = Object.keys(profile.fingerprints || {}).length;
                    docCount = profile.totalDocuments || 0;
                }
            }

            return new KnownLanguageItem(langId, fpCount, docCount, true);
        });

        // アルファベット順にソート
        items.sort((a, b) => a.langId.localeCompare(b.langId));

        return Promise.resolve(items);
    }
}

export class KnownLanguageItem extends vscode.TreeItem {
    constructor(
        public readonly langId: string,
        public readonly profileSize: number,
        public readonly documentCount: number,
        public readonly isLanguage: boolean
    ) {
        super(isLanguage ? langId : langId, vscode.TreeItemCollapsibleState.None);
        
        if (isLanguage) {
            this.description = `${profileSize} fingerprints / ${documentCount} docs`;
            this.tooltip = `Language: ${langId}\nLearned fingerprints: ${profileSize}\nLearned documents: ${documentCount}`;
            this.iconPath = new vscode.ThemeIcon('database');
            // This contextValue is important: it matches "viewItem == knownLanguage" in package.json
            this.contextValue = 'knownLanguage';
        } else {
            this.tooltip = 'No data';
            this.iconPath = new vscode.ThemeIcon('info');
        }
    }
}
