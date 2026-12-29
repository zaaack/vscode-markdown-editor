/** The tabs of VS Code 1.67 and later: newer than the types of the project. */

import * as vscode from 'vscode'

export interface Tab {
  input?: { viewType?: string; uri?: vscode.Uri }
  group: TabGroup
}

export interface TabGroup {
  viewColumn: number
  activeTab?: Tab
  tabs: readonly Tab[]
}

interface TabGroups {
  all: readonly TabGroup[]
  activeTabGroup: TabGroup
  onDidChangeTabs: vscode.Event<unknown>
  onDidChangeTabGroups: vscode.Event<unknown>
  close(tab: Tab, preserveFocus?: boolean): Thenable<boolean>
}

/** Missing before VS Code 1.67 */
export const hasTabGroups = () => 'tabGroups' in vscode.window

export const tabGroups = () => (vscode.window as unknown as { tabGroups: TabGroups }).tabGroups
