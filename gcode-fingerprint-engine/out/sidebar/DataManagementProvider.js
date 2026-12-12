"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.KnownLanguageItem = exports.DataManagementProvider = void 0;
const vscode = __importStar(require("vscode"));
class DataManagementProvider {
    context;
    _onDidChangeTreeData = new vscode.EventEmitter();
    onDidChangeTreeData = this._onDidChangeTreeData.event;
    constructor(context) {
        this.context = context;
    }
    refresh() {
        this._onDidChangeTreeData.fire();
    }
    getTreeItem(element) {
        return element;
    }
    getChildren(element) {
        if (element) {
            return Promise.resolve([]);
        }
        const knownLanguages = this.context.globalState.get('known_languages') || [];
        if (knownLanguages.length === 0) {
            return Promise.resolve([new KnownLanguageItem('No learning data found', 0, 0, false)]);
        }
        const items = knownLanguages.map(langId => {
            const raw = this.context.globalState.get(`profile_${langId}`);
            let fpCount = 0;
            let docCount = 0;
            if (raw) {
                if (Array.isArray(raw)) {
                    // 旧形式 (string[]) のまま読み込まれた場合
                    fpCount = raw.length;
                    docCount = 0; // 過去データは不明
                }
                else {
                    // 新形式 (StateProfile)
                    const profile = raw;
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
exports.DataManagementProvider = DataManagementProvider;
class KnownLanguageItem extends vscode.TreeItem {
    langId;
    profileSize;
    documentCount;
    isLanguage;
    constructor(langId, profileSize, documentCount, isLanguage) {
        super(isLanguage ? langId : langId, vscode.TreeItemCollapsibleState.None);
        this.langId = langId;
        this.profileSize = profileSize;
        this.documentCount = documentCount;
        this.isLanguage = isLanguage;
        if (isLanguage) {
            this.description = `${profileSize} fingerprints / ${documentCount} docs`;
            this.tooltip = `Language: ${langId}\nLearned fingerprints: ${profileSize}\nLearned documents: ${documentCount}`;
            this.iconPath = new vscode.ThemeIcon('database');
            // This contextValue is important: it matches "viewItem == knownLanguage" in package.json
            this.contextValue = 'knownLanguage';
        }
        else {
            this.tooltip = 'No data';
            this.iconPath = new vscode.ThemeIcon('info');
        }
    }
}
exports.KnownLanguageItem = KnownLanguageItem;
//# sourceMappingURL=DataManagementProvider.js.map