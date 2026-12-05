/**
 * Graph interaction handling: pan, zoom, hit-testing, click.
 */
import {
  type GraphNode,
  toggleRow,
  type FlatRow,
  type Row,
} from './projection';
import type { JsonPath } from '../json/types';
import type { BoundingBox } from './layout';

export interface ViewportState {
  panX: number;
  panY: number;
  zoom: number;
}

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.15;

export class GraphInteractions {
  private readonly canvas: HTMLCanvasElement;
  private state: ViewportState = { panX: 40, panY: 40, zoom: 1 };
  private isPanning = false;
  private didPan = false;
  private panStart = { x: 0, y: 0 };
  private readonly onToggleRow: (row: Row) => void;
  private readonly onViewportChange: () => void;
  private readonly onSelectPath?: (path: JsonPath) => void;
  private flatRows: FlatRow[] = [];
  private nodes: GraphNode[] = [];
  private rowIndices = new Map<Row, number>();
  private hoveredRowIndex = -1;
  private selectedNodeIndex = -1;
  private readonly eventController = new AbortController();
  private readonly resizeObserver: ResizeObserver;
  private viewportFrame: number | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    onToggleRow: (row: Row) => void,
    onViewportChange: () => void,
    onSelectPath?: (path: JsonPath) => void
  ) {
    this.canvas = canvas;
    this.onToggleRow = onToggleRow;
    this.onViewportChange = onViewportChange;
    this.onSelectPath = onSelectPath;
    this.resizeObserver = new ResizeObserver(() => this.scheduleViewportChange());
    this.resizeObserver.observe(canvas);
    this.bindEvents();
    this.applyTransform();
  }

  setFlatRows(rows: FlatRow[]): void {
    this.flatRows = rows;
    this.rowIndices = new Map(rows.map((fr, idx) => [fr.row, idx]));
  }

  setNodes(nodes: GraphNode[]): void {
    this.nodes = nodes;
  }

  getState(): ViewportState {
    return this.state;
  }

  getHoveredRowIndex(): number {
    return this.hoveredRowIndex;
  }

  getSelectedNodeIndex(): number {
    return this.selectedNodeIndex;
  }

  private bindEvents(): void {
    const { signal } = this.eventController;

    this.canvas.addEventListener('mousedown', this.onMouseDown, { signal });
    document.addEventListener('mousemove', this.onMouseMove, { signal });
    document.addEventListener('mouseup', this.onMouseUp, { signal });
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false, signal });
    this.canvas.addEventListener('click', this.onClick, { signal });
    this.canvas.addEventListener('dblclick', this.onDoubleClick, { signal });
    this.canvas.addEventListener('touchstart', this.onTouchStart, { passive: false, signal });
    this.canvas.addEventListener('touchmove', this.onTouchMove, { passive: false, signal });
    this.canvas.addEventListener('touchend', this.onTouchEnd, { signal });
  }

  private hitTest(clientX: number, clientY: number): { nodeIndex: number; rowIndex: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    const gx = (clientX - rect.left - this.state.panX) / this.state.zoom;
    const gy = (clientY - rect.top - this.state.panY) / this.state.zoom;

    for (let i = this.nodes.length - 1; i >= 0; i--) {
      const node = this.nodes[i];
      if (gx >= node.x && gx <= node.x + node.width && gy >= node.y && gy <= node.y + node.height) {
        if (node.isPill) {
          const rowIndex = this.rowIndices.get(node.rows[0]) ?? -1;
          return { nodeIndex: i, rowIndex };
        }
        const relY = gy - node.y - 10; // PAD_Y = 10
        const localRow = Math.floor(relY / 26); // ROW_H = 26
        if (localRow >= 0 && localRow < node.rows.length) {
          const rowIndex = this.rowIndices.get(node.rows[localRow]) ?? -1;
          return { nodeIndex: i, rowIndex };
        }
        return { nodeIndex: i, rowIndex: -1 };
      }
    }
    return null;
  }

  private onMouseDown = (e: MouseEvent): void => {
    this.isPanning = true;
    this.didPan = false;
    this.panStart = { x: e.clientX - this.state.panX, y: e.clientY - this.state.panY };
    this.canvas.style.cursor = 'grabbing';
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (this.isPanning) {
      const nextX = e.clientX - this.panStart.x;
      const nextY = e.clientY - this.panStart.y;
      if (Math.abs(nextX - this.state.panX) > 2 || Math.abs(nextY - this.state.panY) > 2) {
        this.didPan = true;
      }
      this.state.panX = nextX;
      this.state.panY = nextY;
      this.applyTransform();
      return;
    }

    const hit = this.hitTest(e.clientX, e.clientY);
    const nextHover = hit ? hit.rowIndex : -1;
    this.canvas.style.cursor = hit ? 'pointer' : 'grab';
    if (nextHover !== this.hoveredRowIndex) {
      this.hoveredRowIndex = nextHover;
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
    if (!hit) {
      if (this.selectedNodeIndex !== -1) {
        this.selectedNodeIndex = -1;
        this.scheduleViewportChange();
      }
      return;
    }

    this.selectedNodeIndex = hit.nodeIndex;
    if (hit.rowIndex >= 0 && hit.rowIndex < this.flatRows.length) {
      const fr = this.flatRows[hit.rowIndex];
      this.onSelectPath?.(fr.path);
      const anchorNode = fr.node;
      const oldX = anchorNode.x;
      const oldY = anchorNode.y;
      if (toggleRow(fr)) {
        this.onToggleRow(fr.row);
        const dx = (oldX - anchorNode.x) * this.state.zoom;
        const dy = (oldY - anchorNode.y) * this.state.zoom;
        if (dx !== 0 || dy !== 0) {
          this.state.panX += dx;
          this.state.panY += dy;
          this.applyTransform();
        }
        return;
      }
    } else {
      const node = this.nodes[hit.nodeIndex];
      if (node) this.onSelectPath?.(node.path);
    }
    this.scheduleViewportChange();
  };

  private onDoubleClick = (e: MouseEvent): void => {
    const hit = this.hitTest(e.clientX, e.clientY);
    if (!hit) return;
    const node = this.nodes[hit.nodeIndex];
    if (node) this.centerOnNode(node);
  };

  private onTouchStart = (e: TouchEvent): void => {
    if (e.touches.length === 1) {
      const touch = e.touches[0];
      this.isPanning = true;
      this.didPan = false;
      this.panStart = { x: touch.clientX - this.state.panX, y: touch.clientY - this.state.panY };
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
      this.onViewportChange();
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
      this.state.panX = padding - bounds.minX * zoom + (availW - bounds.width * zoom) / 2;
      this.state.panY = padding - bounds.minY * zoom + (availH - bounds.height * zoom) / 2;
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
