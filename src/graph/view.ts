import { GraphInteractions } from './interactions';
import { GraphCopyControls } from './copy-controls';
import type { FlatRow, GraphNode } from './projection';
import type { JsonPath } from '../json/types';
import { computeBounds, layoutNode } from './layout';
import {
  createGraphRenderIndex,
  drawGraphToCanvas,
  type GraphRenderIndex,
} from './render';

export class GraphView {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly interactions: GraphInteractions;
  private readonly copyControls: GraphCopyControls;
  private root: GraphNode | null = null;
  private highlightIndices = new Set<number>();
  private flatRows: FlatRow[] = [];
  private graphIndex: GraphRenderIndex | null = null;
  private isFilterMode = false;

  constructor(
    canvas: HTMLCanvasElement,
    onRowToggle: () => void,
    onCopyStatus: (message: string, isError: boolean) => void,
    onSelectPath?: (path: JsonPath) => void
  ) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.interactions = new GraphInteractions(
      canvas,
      onRowToggle,
      () => this.renderViewport(),
      onSelectPath
    );
    this.copyControls = new GraphCopyControls(canvas as unknown as SVGSVGElement, onCopyStatus);
  }

  render(
    root: GraphNode,
    highlightIndices: Set<number>,
    flatRows: FlatRow[],
    isFilterMode = false
  ): void {
    this.root = root;
    this.highlightIndices = highlightIndices;
    this.flatRows = flatRows;
    this.isFilterMode = isFilterMode;
    layoutNode(root, 0, 0, 0);
    this.graphIndex = createGraphRenderIndex(root);
    this.renderViewport(true);
  }

  private renderViewport(updateGraphControls = false): void {
    if (!this.root || !this.graphIndex || !this.ctx) return;
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.max(1, Math.floor(rect.width));
    const height = Math.max(1, Math.floor(rect.height));
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.floor(width * dpr);
    const targetH = Math.floor(height * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    drawGraphToCanvas(
      this.ctx,
      width,
      height,
      dpr,
      this.interactions.getState(),
      this.highlightIndices,
      this.interactions.getVisibleBounds(),
      this.graphIndex,
      this.isFilterMode,
      this.interactions.getHoveredRowIndex(),
      this.interactions.getSelectedNodeIndex()
    );

    if (updateGraphControls) {
      this.interactions.setFlatRows(this.flatRows);
      this.interactions.setNodes(this.graphIndex.nodes);
      this.copyControls.setFlatRows(this.flatRows);
      this.copyControls.setNodes(this.graphIndex.nodes);
    }
  }

  clear(): void {
    this.root = null;
    this.highlightIndices = new Set();
    this.flatRows = [];
    this.graphIndex = null;
    if (this.ctx) {
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
    this.interactions.setFlatRows([]);
    this.interactions.setNodes([]);
    this.copyControls.setFlatRows([]);
    this.copyControls.setNodes([]);
  }

  fitToView(root: GraphNode): void {
    layoutNode(root, 0, 0, 0);
    this.interactions.fitToView(computeBounds(root));
  }

  centerOnNode(node: GraphNode): void {
    this.interactions.centerOnNode(node);
  }

  zoomIn(): void {
    this.interactions.zoomIn();
  }

  zoomOut(): void {
    this.interactions.zoomOut();
  }

  destroy(): void {
    this.interactions.destroy();
    this.copyControls.destroy();
  }
}
