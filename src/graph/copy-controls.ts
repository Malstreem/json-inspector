import {
  serializeJsonValue,
  formatJsonPath,
} from './copy';
import type { FlatRow, GraphNode } from './projection';

type CopyAction = 'value' | 'path' | 'key';

/** What the copy controls need to know about the graph under the pointer or cursor. */
export interface GraphCopyTarget {
  getSelectedNode(): GraphNode | null;
  getActiveRow(): FlatRow | null;
  getRowAt(clientX: number, clientY: number): FlatRow | null;
  getRowAnchor(flatRow: FlatRow): { x: number; y: number };
}

export class GraphCopyControls {
  private readonly canvas: HTMLCanvasElement;
  private readonly target: GraphCopyTarget;
  private readonly onStatus: (message: string, isError: boolean) => void;
  private readonly eventController = new AbortController();
  private readonly menu: HTMLDivElement;
  private menuRow: FlatRow | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    target: GraphCopyTarget,
    onStatus: (message: string, isError: boolean) => void
  ) {
    this.canvas = canvas;
    this.target = target;
    this.onStatus = onStatus;
    this.menu = this.createMenu();
    document.body.append(this.menu);
    this.bindEvents();
  }

  /** Close the menu if the row it belongs to is no longer visible. */
  onGraphChange(flatRows: FlatRow[]): void {
    const menuRow = this.menuRow?.row;
    if (menuRow && !flatRows.some(({ row }) => row === menuRow)) this.closeMenu(false);
  }

  destroy(): void {
    this.eventController.abort();
    this.menu.remove();
  }

  private bindEvents(): void {
    const { signal } = this.eventController;
    this.canvas.addEventListener('contextmenu', this.onContextMenu, { signal });
    this.canvas.addEventListener('keydown', this.onCanvasKeyDown, { signal });
    this.menu.addEventListener('toggle', (event) => {
      if ((event as ToggleEvent).newState === 'closed') {
        this.closeMenu(true);
      }
    }, { signal });
    document.addEventListener('click', this.onDocumentClick, { signal });
    document.addEventListener('keydown', this.onDocumentKeyDown, { signal });
  }

  private createMenu(): HTMLDivElement {
    const menu = document.createElement('div');
    menu.className = 'graph-context-menu';
    menu.setAttribute('popover', 'auto');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'Copy graph item');

    const actions: [CopyAction, string][] = [
      ['value', 'Copy value'],
      ['path', 'Copy path'],
      ['key', 'Copy key'],
    ];
    for (const [action, label] of actions) {
      const button = document.createElement('button');
      button.className = 'graph-context-menu-item';
      button.type = 'button';
      button.setAttribute('role', 'menuitem');
      button.tabIndex = -1;
      button.dataset.copyAction = action;
      button.textContent = label;
      menu.append(button);
    }

    menu.addEventListener('click', this.onMenuClick, { signal: this.eventController.signal });
    menu.addEventListener('keydown', this.onMenuKeyDown, { signal: this.eventController.signal });
    return menu;
  }

  private onContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
    const flatRow = this.target.getRowAt(event.clientX, event.clientY);
    if (flatRow) this.showMenu(flatRow, event.clientX, event.clientY);
    else this.closeMenu(false);
  };

  private showMenu(flatRow: FlatRow, x: number, y: number): void {
    this.menuRow = flatRow;
    const keyItem = this.menu.querySelector<HTMLButtonElement>('[data-copy-action="key"]');
    if (keyItem) keyItem.disabled = flatRow.row.key === null;

    const menuWidth = 180;
    const menuHeight = 140;
    this.menu.style.left = `${Math.max(0, Math.min(x, window.innerWidth - menuWidth))}px`;
    this.menu.style.top = `${Math.max(0, Math.min(y, window.innerHeight - menuHeight))}px`;
    this.menu.classList.add('is-open');
    if (typeof this.menu.showPopover === 'function' && !this.menu.matches(':popover-open')) {
      this.menu.showPopover();
    }
    this.menu.querySelector<HTMLButtonElement>('[data-copy-action="value"]')?.focus();
  }

  private onCanvasKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
    const flatRow = this.target.getActiveRow();
    if (!flatRow) return;

    event.preventDefault();
    const { x, y } = this.target.getRowAnchor(flatRow);
    this.showMenu(flatRow, x, y);
  };

  private isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    return target.isContentEditable ||
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      Boolean(target.closest('.graph-context-menu')) ||
      Boolean(target.closest('.cm-editor'));
  }

  private copySelectedNode(action: 'value' | 'path'): void {
    const node = this.target.getSelectedNode();
    if (!node) return;
    try {
      const text = action === 'value'
        ? serializeJsonValue(node.sourceValue)
        : formatJsonPath(node.path);
      this.writeClipboard(text, action);
    } catch (error) {
      this.onStatus(
        error instanceof Error ? error.message : 'Unable to prepare item for copying.',
        true
      );
    }
  }

  private onMenuClick = (event: MouseEvent): void => {
    if (!(event.target instanceof Element) || !this.menuRow) return;
    const button = event.target.closest<HTMLButtonElement>('[data-copy-action]');
    if (!button || button.disabled) return;

    const flatRow = this.menuRow;

    try {
      const action = button.dataset.copyAction;
      if (action === 'value') {
        this.writeClipboard(serializeJsonValue(flatRow.row.sourceValue), 'value');
      } else if (action === 'path') {
        this.writeClipboard(formatJsonPath(flatRow.path), 'path');
      } else if (action === 'key' && flatRow.row.key !== null) {
        this.writeClipboard(flatRow.row.key, 'key');
      }
    } catch (error) {
      this.onStatus(
        error instanceof Error ? error.message : 'Unable to prepare item for copying.',
        true
      );
    }
  };

  private writeClipboard(text: string, label: string): void {
    if (!navigator.clipboard?.writeText) {
      this.onStatus('Clipboard access is unavailable in this browser.', true);
      return;
    }

    void navigator.clipboard.writeText(text).then(() => {
      this.onStatus(`Copied ${label}.`, false);
      this.closeMenu(true);
    }).catch((error: unknown) => {
      const detail = error instanceof Error ? `: ${error.message}` : '';
      this.onStatus(`Unable to copy ${label}${detail}`, true);
    });
  }

  private onMenuKeyDown = (event: KeyboardEvent): void => {
    const items = [...this.menu.querySelectorAll<HTMLButtonElement>(
      '[role="menuitem"]:not(:disabled)'
    )];
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    let nextIndex: number | null = null;

    if (event.key === 'Escape') {
      event.preventDefault();
      this.closeMenu(true);
    } else if (event.key === 'ArrowDown') {
      nextIndex = (currentIndex + 1) % items.length;
    } else if (event.key === 'ArrowUp') {
      nextIndex = (currentIndex - 1 + items.length) % items.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = items.length - 1;
    }

    if (nextIndex !== null && items[nextIndex]) {
      event.preventDefault();
      items[nextIndex].focus();
    }
  };

  private onDocumentClick = (event: MouseEvent): void => {
    if (!(event.target instanceof Node) || !this.menu.contains(event.target)) {
      this.closeMenu(false);
    }
  };

  private onDocumentKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && this.menu.classList.contains('is-open')) {
      this.closeMenu(true);
    }

    if ((!event.ctrlKey && !event.metaKey) ||
      event.key.toLowerCase() !== 'c' ||
      this.isEditableTarget(event.target) ||
      // Text selected elsewhere wins, unless the graph itself has focus.
      (event.target !== this.canvas && Boolean(window.getSelection()?.toString())) ||
      !this.target.getSelectedNode()) {
      return;
    }

    event.preventDefault();
    this.copySelectedNode(event.altKey ? 'path' : 'value');
  };

  private closeMenu(restoreFocus: boolean): void {
    if (typeof this.menu.hidePopover === 'function' && this.menu.matches(':popover-open')) {
      this.menu.hidePopover();
    }
    if (!this.menu.classList.contains('is-open')) return;
    this.menu.classList.remove('is-open');

    // Take focus back only from the menu, never from wherever the user went next.
    const focused = document.activeElement;
    if (restoreFocus && (focused === document.body || this.menu.contains(focused))) {
      this.canvas.focus();
    }

    this.menuRow = null;
  }
}
