// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JsonPath, JsonValue } from '../../json/types';
import { buildGraph, collapseAll, flattenRows, PAD_Y, ROW_H, type GraphNode } from '../projection';
import { GraphView } from '../view';

// The initial pan is 40px at 1x zoom and the root card is laid out from y = 0.
const INITIAL_PAN = 40;

describe('GraphView interactions', () => {
  let canvas: HTMLCanvasElement;
  let view: GraphView;
  let root: GraphNode;
  const writeText = vi.fn(async (_text: string) => {});
  const onStatus = vi.fn();
  const onSelectPath = vi.fn((_path: JsonPath) => {});
  const onAnnounce = vi.fn((_message: string) => {});

  function refresh(): void {
    view.render(root, new Set(), flattenRows(root));
  }

  function show(value: JsonValue): void {
    root = buildGraph(value).root;
    refresh();
  }

  function pointAt(rowIndex: number): { clientX: number; clientY: number } {
    const { node, rowIndex: localRow } = flattenRows(root)[rowIndex];
    return {
      clientX: INITIAL_PAN + node.x + 20,
      clientY: INITIAL_PAN + node.y + PAD_Y + localRow * ROW_H + ROW_H / 2,
    };
  }

  function click(rowIndex: number): void {
    const point = pointAt(rowIndex);
    canvas.dispatchEvent(new MouseEvent('mousedown', { ...point, bubbles: true }));
    canvas.dispatchEvent(new MouseEvent('mouseup', { ...point, bubbles: true }));
    canvas.dispatchEvent(new MouseEvent('click', { ...point, bubbles: true }));
  }

  function press(key: string, init: KeyboardEventInit = {}): void {
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
  }

  const menu = () => document.querySelector<HTMLElement>('.graph-context-menu')!;
  const menuItem = (action: string) =>
    menu().querySelector<HTMLButtonElement>(`[data-copy-action="${action}"]`)!;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('ResizeObserver', class {
      observe(): void {}
      disconnect(): void {}
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

    canvas = document.createElement('canvas');
    canvas.tabIndex = 0;
    canvas.getBoundingClientRect = () => new DOMRect(0, 0, 2000, 2000);
    document.body.append(canvas);
    view = new GraphView(canvas, {
      onRowToggle: refresh,
      onCopyStatus: onStatus,
      onSelectPath,
      onAnnounce,
    });
  });

  afterEach(() => {
    view.destroy();
    canvas.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('copies the clicked node as JSON or as a path', () => {
    show({ branch: { leaf: 1 } });
    click(1);

    press('c', { ctrlKey: true });
    expect(writeText).toHaveBeenLastCalledWith('{\n  "leaf": 1\n}');
    press('c', { ctrlKey: true, altKey: true });
    expect(writeText).toHaveBeenLastCalledWith('$.branch');
  });

  it('copies the right-clicked row from the context menu', () => {
    show({ a: 'first', b: 'second' });
    canvas.dispatchEvent(new MouseEvent('contextmenu', { ...pointAt(1), bubbles: true, cancelable: true }));

    expect(menu().classList.contains('is-open')).toBe(true);
    menuItem('value').click();
    expect(writeText).toHaveBeenLastCalledWith('"second"');
    menuItem('path').click();
    expect(writeText).toHaveBeenLastCalledWith('$.b');
    menuItem('key').click();
    expect(writeText).toHaveBeenLastCalledWith('b');
  });

  it('keeps the menu open across re-renders until its row disappears', () => {
    show({ a: 1 });
    canvas.dispatchEvent(new MouseEvent('contextmenu', { ...pointAt(0), bubbles: true, cancelable: true }));

    refresh();
    expect(menu().classList.contains('is-open')).toBe(true);
    show({ a: 1 });
    expect(menu().classList.contains('is-open')).toBe(false);
  });

  it('keeps the same node selected when branches before it change', () => {
    show({ first: { inner: { deep: 1 } }, second: { leaf: 2 } });
    const rows = flattenRows(root);
    click(rows.findIndex(({ row }) => row.key === 'leaf'));

    rows[0].row.isExpanded = false; // Removes a node ahead of the selected one.
    refresh();
    press('c', { ctrlKey: true, altKey: true });
    expect(writeText).toHaveBeenLastCalledWith('$.second');
  });

  it('drops the selection when its node is hidden or the document changes', () => {
    show({ branch: { leaf: 1 } });
    click(1);
    collapseAll(root);
    refresh();
    press('c', { ctrlKey: true });

    click(0);
    show({ other: 1 });
    press('c', { ctrlKey: true });
    expect(writeText).not.toHaveBeenCalled();
  });

  it('navigates and toggles rows from the keyboard', () => {
    show({ branch: { leaf: 1 }, last: true });

    press('ArrowDown');
    expect(onAnnounce).toHaveBeenLastCalledWith('branch: {1 key}, expanded');
    press('ArrowRight');
    expect(onSelectPath).toHaveBeenLastCalledWith(['branch', 'leaf']);
    press('ArrowLeft');
    expect(onSelectPath).toHaveBeenLastCalledWith(['branch']);
    press('Enter');
    expect(onAnnounce).toHaveBeenLastCalledWith('branch: {1 key}, collapsed');
    press('ArrowDown');
    expect(onAnnounce).toHaveBeenLastCalledWith('last: true');
    press('Home');
    press(' ');
    expect(onAnnounce).toHaveBeenLastCalledWith('branch: {1 key}, expanded');
    press('End');
    expect(onAnnounce).toHaveBeenLastCalledWith('last: true');
  });

  it('opens the copy menu for the keyboard-focused row', () => {
    show({ a: 1, b: 2 });
    press('End');
    press('F10', { shiftKey: true });
    expect(menu().classList.contains('is-open')).toBe(true);
    menuItem('path').click();
    expect(writeText).toHaveBeenLastCalledWith('$.b');
  });

  it('centres the graph when fitting it to the view', () => {
    show({ a: 1, b: 2 });
    view.fitToView(root);
    canvas.dispatchEvent(new MouseEvent('click', { clientX: 1000, clientY: 1000 - 5, bubbles: true }));
    expect(onSelectPath).toHaveBeenLastCalledWith(['a']);
    canvas.dispatchEvent(new MouseEvent('click', { clientX: 1000, clientY: 1000 + 5, bubbles: true }));
    expect(onSelectPath).toHaveBeenLastCalledWith(['b']);
  });
});
