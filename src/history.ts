// Snapshot-based undo/redo. Maps are small text documents, so whole snapshots are cheap and simple.

import { cloneContent, type MapContent } from "./model.js";

const LIMIT = 200;

export class History {
  private undoStack: MapContent[] = [];
  private redoStack: MapContent[] = [];

  /** Call BEFORE mutating, with the content as it is now. */
  record(current: MapContent): void {
    this.undoStack.push(cloneContent(current));
    if (this.undoStack.length > LIMIT) this.undoStack.shift();
    this.redoStack = [];
  }

  /** Discards the most recent record (e.g. an edit that turned out to change nothing). */
  dropLast(): void {
    this.undoStack.pop();
  }

  undo(current: MapContent): MapContent | null {
    const prev = this.undoStack.pop();
    if (!prev) return null;
    this.redoStack.push(cloneContent(current));
    return prev;
  }

  redo(current: MapContent): MapContent | null {
    const next = this.redoStack.pop();
    if (!next) return null;
    this.undoStack.push(cloneContent(current));
    return next;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }
}
