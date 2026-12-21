export interface Layer {
  id: string;
  name: string;
  visible: boolean;
  opacity: number; // 0..1
  width: number;
  height: number;
  /** RGBA pixel data, length = width*height*4 */
  data: Uint8ClampedArray;
}

export interface Frame {
  id: string;
  name: string;
  layers: Layer[];
}

export interface Project {
  name: string;
  width: number;
  height: number;
  frames: Frame[];
  /** hex colors of the active palette, e.g. "#ff004d" */
  palette: string[];
  activeFrame: number;
}

export interface Selection {
  x: number;
  y: number;
  w: number;
  h: number;
  /** RGBA contents of the selection (w*h*4) */
  data: Uint8ClampedArray;
}

export type ToolId =
  | 'pencil'
  | 'eraser'
  | 'fill'
  | 'eyedropper'
  | 'line'
  | 'rect'
  | 'ellipse'
  | 'select'
  | 'pan';

export interface EditorSettings {
  tool: ToolId;
  color: string; // hex, primary
  color2: string; // hex, secondary (right-drag / X swap)
  brushSize: number;
  grid: boolean;
  onionSkin: boolean;
  showCheckerboard: boolean;
}
