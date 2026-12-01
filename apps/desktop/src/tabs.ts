// A tab opened by a single click is transient: it stays italic until the user keeps it. VS Code
// calls this a preview tab. Keeping it happens on a double click, on editing the document, or when
// the tab is finally closed. Only one tab can be transient at a time, so the next single click
// reuses that slot instead of adding another tab.
export interface TransientTab {
  preview: boolean;
  dirty: boolean;
  autosave: { writing: boolean };
}

/**
 * Index of the tab a single click on a file may reuse, or -1 when the click must add a tab.
 * A tab with unsaved edits or a write still in flight is never replaced, so a click can never
 * throw away work.
 */
export function previewSlot(tabs: readonly TransientTab[]): number {
  return tabs.findIndex((tab) => tab.preview && !tab.dirty && !tab.autosave.writing);
}
