/**
 * Graph interaction handling: pan, zoom, hit-testing, selection, and keyboard
 * navigation. Owns the only record of what is selected; nodes and rows are held
 * by reference, so selection survives branches opening and closing around it.
 */
import {
  PAD_Y,
  ROW_H,
  type GraphNode,
  isExpandable,
  toggleRow,
  type FlatRow,
  type Row,
} from './projection';
import type { JsonPath } from '../json/types';
import type { BoundingBox } from './layout';
import type { CanvasInteractionState } from './render';

export interface ViewportState {
  panX: number;
  panY: number;
  zoom: number;
}

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.15;
const PAN_THRESHOLD = 2;
const REVEAL_MARGIN = 24;

export interface GraphInteractionCallbacks {
  onToggleRow: () => void;
  onViewportChange: () => void;
  onSelectPath?: (path: JsonPath) => void;
  /** Fires when a different node becomes selected. */
  onSelectNode?: (node: GraphNode) => void;
  /** Describes the keyboard-focused row for assistive technology. */
  onAnnounce?: (message: string) => void;
}

interface GraphHit {
  node: GraphNode;
  flatRow: FlatRow | null;
}

export class GraphInteractions {
  private readonly canvas: HTMLCanvasElement;
  private state: ViewportState = { panX: 40, panY: 40, zoom: 1 };
  private isPanning = false;
  private didPan = false;
  private panStart = { x: 0, y: 0 };
  private panOrigin = { x: 0, y: 0 };
  private readonly callbacks: GraphInteractionCallbacks;
  private flatRows: FlatRow[] = [];
  private nodes: GraphNode[] = [];
  private rowIndices = new Map<Row, number>();
  private hoveredRow: Row | null = null;
  private selectedNode: GraphNode | null = null;
  private activeRow: Row | null = null;
  private isKeyboardActive = false;
  private readonly eventController = new AbortController();
  private readonly resizeObserver: ResizeObserver;
  private viewportFrame: number | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    callbacks: GraphInteractionCallbacks
  ) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.resizeObserver = new ResizeObserver(() => this.scheduleViewportChange());
    this.resizeObserver.observe(canvas);
    this.bindEvents();
    this.applyTransform();
  }

  /** Replace the visible graph, dropping references to anything no longer shown. */
  setGraph(flatRows: FlatRow[], nodes: GraphNode[]): void {
    this.flatRows = flatRows;
    this.nodes = nodes;
    this.rowIndices = new Map(flatRows.map((flatRow, index) => [flatRow.row, index]));
    if (this.selectedNode && !nodes.includes(this.selectedNode)) this.selectedNode = null;
    if (this.activeRow && !this.rowIndices.has(this.activeRow)) this.activeRow = null;
    if (this.hoveredRow && !this.rowIndices.has(this.hoveredRow)) this.hoveredRow = null;
  }

  getState(): ViewportState {
    return this.state;
  }

  getInteractionState(): CanvasInteractionState {
    return {
      hoveredRow: this.hoveredRow,
      focusedRow: this.isKeyboardActive ? this.activeRow : null,
      selectedNode: this.selectedNode,
    };
  }

  getSelectedNode(): GraphNode | null {
    return this.selectedNode;
  }

  getActiveRow(): FlatRow | null {
    return this.findFlatRow(this.activeRow);
  }

  getRowAt(clientX: number, clientY: number): FlatRow | null {
    return this.hitTest(clientX, clientY)?.flatRow ?? null;
  }

  /** Client coordinates of a row's bottom-left corner. */
  getRowAnchor(flatRow: FlatRow): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const { left, bottom } = this.getRowBox(flatRow);
    return { x: rect.left + left, y: rect.top + bottom };
  }

  private bindEvents(): void {
    const { signal } = this.eventController;

    this.canvas.addEventListener('mousedown', this.onMouseDown, { signal });
    document.addEventListener('mousemove', this.onMouseMove, { signal });
    document.addEventListener('mouseup', this.onMouseUp, { signal });
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false, signal });
    this.canvas.addEventListener('click', this.onClick, { signal });
    this.canvas.addEventListener('keydown', this.onKeyDown, { signal });
    this.canvas.addEventListener('blur', this.onBlur, { signal });
    this.canvas.addEventListener('dblclick', this.onDoubleClick, { signal });
    this.canvas.addEventListener('touchstart', this.onTouchStart, { passive: false, signal });
    this.canvas.addEventListener('touchmove', this.onTouchMove, { passive: false, signal });
    this.canvas.addEventListener('touchend', this.onTouchEnd, { signal });
  }

  private hitTest(clientX: number, clientY: number): GraphHit | null {
    const rect = this.canvas.getBoundingClientRect();
    const gx = (clientX - rect.left - this.state.panX) / this.state.zoom;
    const gy = (clientY - rect.top - this.state.panY) / this.state.zoom;

    for (let i = this.nodes.length - 1; i >= 0; i--) {
      const node = this.nodes[i];
      if (gx >= node.x && gx <= node.x + node.width && gy >= node.y && gy <= node.y + node.height) {
        const localRow = node.isPill ? 0 : Math.floor((gy - node.y - PAD_Y) / ROW_H);
        return { node, flatRow: this.findFlatRow(node.rows[localRow] ?? null) };
      }
    }
    return null;
  }

  private findFlatRow(row: Row | null): FlatRow | null {
    const index = row ? this.rowIndices.get(row) : undefined;
    return index === undefined ? null : this.flatRows[index];
  }

  /** Row bounds in canvas CSS pixels. */
  private getRowBox({ node, rowIndex }: FlatRow): {
    left: number;
    right: number;
    top: number;
    bottom: number;
  } {
    const { panX, panY, zoom } = this.state;
    const top = node.isPill ? node.y : node.y + PAD_Y + rowIndex * ROW_H;
    const height = node.isPill ? node.height : ROW_H;
    return {
      left: panX + node.x * zoom,
      right: panX + (node.x + node.width) * zoom,
      top: panY + top * zoom,
      bottom: panY + (top + height) * zoom,
    };
  }

  private startPan(point: { clientX: number; clientY: number }): void {
    this.isPanning = true;
    this.didPan = false;
    this.panOrigin = { x: this.state.panX, y: this.state.panY };
    this.panStart = {
      x: point.clientX - this.state.panX,
      y: point.clientY - this.state.panY,
    };
  }

  private onMouseDown = (e: MouseEvent): void => {
    this.setKeyboardActive(false);
    if (e.button === 2) return; // The right button opens the copy menu.
    this.startPan(e);
    this.canvas.style.cursor = 'grabbing';
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (this.isPanning) {
      const nextX = e.clientX - this.panStart.x;
      const nextY = e.clientY - this.panStart.y;
      if (
        Math.abs(nextX - this.panOrigin.x) > PAN_THRESHOLD ||
        Math.abs(nextY - this.panOrigin.y) > PAN_THRESHOLD
      ) {
        this.didPan = true;
      }
      this.state.panX = nextX;
      this.state.panY = nextY;
      this.applyTransform();
      return;
    }

    const hit = this.hitTest(e.clientX, e.clientY);
    const nextHover = hit?.flatRow?.row ?? null;
    this.canvas.style.cursor = hit ? 'pointer' : 'grab';
    if (nextHover !== this.hoveredRow) {
      this.hoveredRow = nextHover;
      this.scheduleViewportChange();
    }
  };

  private onMouseUp = (): void => {
    if (!this.isPanning) return;
    this.isPanning = false;
    this.canvas.style.cursor = '';
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const rect = this.canvas.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    const delta = e.deltaY > 0 ? -ZOOM_STEP : ZOOM_STEP;
    this.zoomAtPoint(this.state.zoom + delta, mouseX, mouseY);
  };

  private onClick = (e: MouseEvent): void => {
    if (this.didPan) return;
    const hit = this.hitTest(e.clientX, e.clientY);
    this.select(hit?.node ?? null, hit?.flatRow ?? null);
    if (hit?.flatRow) this.toggle(hit.flatRow);
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || this.flatRows.length === 0) return;

    const active = this.getActiveRow();
    let next: FlatRow | null;
    if (e.key === 'Home') {
      next = this.flatRows[0];
    } else if (e.key === 'End') {
      next = this.flatRows[this.flatRows.length - 1];
    } else if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', ' '].includes(e.key)) {
      return;
    } else if (!active) {
      // The first key press only shows where the keyboard cursor is.
      next = this.selectedNode ? this.findFlatRow(this.selectedNode.rows[0] ?? null) : null;
      next ??= this.flatRows[0];
    } else {
      next = this.applyKey(e.key, active);
    }

    e.preventDefault();
    this.setKeyboardActive(true);
    if (!next) return;
    if (next !== active) this.select(next.node, next);
    this.revealRow(next);
    this.callbacks.onAnnounce?.(this.describeRow(next));
  };

  /** Apply a navigation key and return the row that is active afterwards. */
  private applyKey(key: string, active: FlatRow): FlatRow | null {
    const index = this.flatRows.indexOf(active);
    const canExpand = isExpandable(active.row);
    const isExpanded = canExpand && Boolean(active.row.isExpanded);

    if (key === 'ArrowUp') return this.flatRows[index - 1] ?? active;
    if (key === 'ArrowDown' || (key === 'ArrowRight' && isExpanded)) {
      return this.flatRows[index + 1] ?? active;
    }
    if (key === 'ArrowLeft' && !isExpanded) {
      return this.flatRows.find(({ row }) => row.children?.includes(active.node)) ?? active;
    }
    if (canExpand) this.toggle(active);
    return this.getActiveRow();
  }

  private onBlur = (): void => {
    this.setKeyboardActive(false);
  };

  private setKeyboardActive(isActive: boolean): void {
    if (this.isKeyboardActive === isActive) return;
    this.isKeyboardActive = isActive;
    this.scheduleViewportChange();
  }

  private select(node: GraphNode | null, flatRow: FlatRow | null): void {
    const isNewNode = node !== this.selectedNode;
    this.selectedNode = node;
    this.activeRow = flatRow?.row ?? null;
    this.scheduleViewportChange();
    if (!node) return;
    if (isNewNode) this.callbacks.onSelectNode?.(node);
    this.callbacks.onSelectPath?.(flatRow?.path ?? node.path);
  }

  /** Toggle a branch while keeping its card at the same place on screen. */
  private toggle(flatRow: FlatRow): void {
    const { node } = flatRow;
    const { x, y } = node;
    if (!toggleRow(flatRow)) return;
    this.callbacks.onToggleRow();
    this.state.panX += (x - node.x) * this.state.zoom;
    this.state.panY += (y - node.y) * this.state.zoom;
    this.applyTransform();
  }

  /** Pan just far enough to bring a row into view. */
  private revealRow(flatRow: FlatRow): void {
    const { width, height } = this.canvas.getBoundingClientRect();
    if (width <= 0 || height <= 0) return;
    const { left, right, top, bottom } = this.getRowBox(flatRow);
    // The left and top edges win when a row is larger than the viewport.
    const dx = Math.max(REVEAL_MARGIN - left, Math.min(0, width - REVEAL_MARGIN - right));
    const dy = Math.max(REVEAL_MARGIN - top, Math.min(0, height - REVEAL_MARGIN - bottom));
    if (dx === 0 && dy === 0) return;
    this.state.panX += dx;
    this.state.panY += dy;
    this.applyTransform();
  }

  private describeRow({ row }: FlatRow): string {
    const label = row.key === null ? row.value : `${row.key}: ${row.value}`;
    if (!isExpandable(row)) return label;
    return `${label}, ${row.isExpanded ? 'expanded' : 'collapsed'}`;
  }

  private onDoubleClick = (e: MouseEvent): void => {
    const hit = this.hitTest(e.clientX, e.clientY);
    if (hit) this.centerOnNode(hit.node);
  };

  private onTouchStart = (e: TouchEvent): void => {
    if (e.touches.length === 1) {
      this.startPan(e.touches[0]);
    }
  };

  private onTouchMove = (e: TouchEvent): void => {
    if (!this.isPanning || e.touches.length !== 1) return;
    e.preventDefault();
    const touch = e.touches[0];
    this.didPan = true;
    this.state.panX = touch.clientX - this.panStart.x;
    this.state.panY = touch.clientY - this.panStart.y;
    this.applyTransform();
  };

  private onTouchEnd = (): void => {
    this.isPanning = false;
  };

  private applyTransform(): void {
    const parent = this.canvas.parentElement;
    if (parent) {
      const gridSize = Math.max(12, Math.min(96, Math.round(24 * this.state.zoom)));
      parent.style.backgroundPosition = `${this.state.panX}px ${this.state.panY}px`;
      parent.style.backgroundSize = `${gridSize}px ${gridSize}px`;
    }
    this.scheduleViewportChange();
  }

  private scheduleViewportChange(): void {
    if (this.viewportFrame !== null) return;
    this.viewportFrame = requestAnimationFrame(() => {
      this.viewportFrame = null;
      this.callbacks.onViewportChange();
    });
  }

  getVisibleBounds(): BoundingBox {
    const { width, height } = this.canvas.getBoundingClientRect();
    if (width <= 0 || height <= 0) {
      return {
        minX: -Infinity,
        minY: -Infinity,
        maxX: Infinity,
        maxY: Infinity,
        width: Infinity,
        height: Infinity,
      };
    }

    const overscan = 100 / this.state.zoom;
    const minX = (-this.state.panX) / this.state.zoom - overscan;
    const minY = (-this.state.panY) / this.state.zoom - overscan;
    const maxX = (width - this.state.panX) / this.state.zoom + overscan;
    const maxY = (height - this.state.panY) / this.state.zoom + overscan;
    return {
      minX,
      minY,
      maxX,
      maxY,
      width: maxX - minX,
      height: maxY - minY,
    };
  }

  private zoomAtPoint(nextZoom: number, x: number, y: number): void {
    const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
    const scale = zoom / this.state.zoom;
    this.state.panX = x - (x - this.state.panX) * scale;
    this.state.panY = y - (y - this.state.panY) * scale;
    this.state.zoom = zoom;
    this.applyTransform();
  }

  zoomIn(): void {
    const { width, height } = this.canvas.getBoundingClientRect();
    this.zoomAtPoint(this.state.zoom + ZOOM_STEP, width / 2, height / 2);
  }

  zoomOut(): void {
    const { width, height } = this.canvas.getBoundingClientRect();
    this.zoomAtPoint(this.state.zoom - ZOOM_STEP, width / 2, height / 2);
  }

  fitToView(bounds: BoundingBox): void {
    const { width: availW, height: availH } = this.canvas.getBoundingClientRect();
    if (availW <= 0 || availH <= 0 || bounds.width <= 0 || bounds.height <= 0) {
      this.state = { panX: 40, panY: 40, zoom: 1 };
    } else {
      const padding = 40;
      const scaleX = (availW - padding * 2) / bounds.width;
      const scaleY = (availH - padding * 2) / bounds.height;
      const zoom = Math.max(MIN_ZOOM, Math.min(1.2, Math.min(scaleX, scaleY)));
      this.state.zoom = zoom;
      this.state.panX = -bounds.minX * zoom + (availW - bounds.width * zoom) / 2;
      this.state.panY = -bounds.minY * zoom + (availH - bounds.height * zoom) / 2;
    }
    this.applyTransform();
  }

  centerOnNode(node: GraphNode): void {
    const { width, height } = this.canvas.getBoundingClientRect();
    if (width <= 0 || height <= 0) return;
    const cx = width / 2;
    const cy = height / 2;
    this.state.panX = cx - (node.x + node.width / 2) * this.state.zoom;
    this.state.panY = cy - (node.y + node.height / 2) * this.state.zoom;
    this.applyTransform();
  }

  destroy(): void {
    this.eventController.abort();
    this.resizeObserver.disconnect();
    if (this.viewportFrame !== null) {
      cancelAnimationFrame(this.viewportFrame);
      this.viewportFrame = null;
    }
  }
}
