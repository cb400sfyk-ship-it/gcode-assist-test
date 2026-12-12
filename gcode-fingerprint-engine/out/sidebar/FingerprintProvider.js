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
exports.LanguageScoreItem = exports.FingerprintProvider = void 0;
const vscode = __importStar(require("vscode"));
class FingerprintProvider {
    _onDidChangeTreeData = new vscode.EventEmitter();
    onDidChangeTreeData = this._onDidChangeTreeData.event;
    scores = [];
    currentDocumentUri;
    constructor() { }
    refresh(scores, uri) {
        this.scores = scores;
        this.currentDocumentUri = uri;
        this._onDidChangeTreeData.fire();
    }
    getTreeItem(element) {
        return element;
    }
    getChildren(element) {
        if (element) {
            return Promise.resolve([]);
        }
        if (this.scores.length === 0) {
            return Promise.resolve([new LanguageScoreItem('No matches found', 0, false, undefined)]);
        }
        const items = this.scores.map(s => {
            const matchPercentage = Math.round(s.score * 100);
            return new LanguageScoreItem(s.langId, matchPercentage, true, this.currentDocumentUri);
        });
        return Promise.resolve(items);
    }
}
exports.FingerprintProvider = FingerprintProvider;
class LanguageScoreItem extends vscode.TreeItem {
    langId;
    scorePercentage;
    isClickable;
    uri;
    constructor(langId, scorePercentage, isClickable, uri) {
        super(isClickable ? `${langId}` : langId, vscode.TreeItemCollapsibleState.None);
        this.langId = langId;
        this.scorePercentage = scorePercentage;
        this.isClickable = isClickable;
        this.uri = uri;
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
        }
        else {
            this.tooltip = 'No fingerprint data found for this document';
            this.iconPath = new vscode.ThemeIcon('info');
        }
    }
}
exports.LanguageScoreItem = LanguageScoreItem;
//# sourceMappingURL=FingerprintProvider.js.map