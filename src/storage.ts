import { serializeProject, deserializeProject, createProject } from './core/project';
import { PALETTES, DEFAULT_PALETTE } from './core/palette';
import type { Project } from './core/types';

const AUTOSAVE_KEY = 'tinypaint.autosave.v1';

export function newProject(w = 64, h = 64, paletteId = 'pico8'): Project {
  const pal = PALETTES.find((p) => p.id === paletteId);
  return createProject(w, h, pal ? pal.colors.slice() : DEFAULT_PALETTE.slice());
}

export function saveProjectFile(project: Project): void {
  const blob = new Blob([serializeProject(project)], { type: 'application/json' });
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = `${project.name.replace(/[^\w\- ]+/g, '') || 'untitled'}.tinypaint.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function projectToFile(project: Project): Blob {
  return new Blob([serializeProject(project)], { type: 'application/json' });
}

export async function openProjectFile(file: Blob): Promise<Project> {
  const text = await file.text();
  return deserializeProject(text);
}

export function autosave(project: Project): void {
  try {
    localStorage.setItem(AUTOSAVE_KEY, serializeProject(project));
  } catch {
    // storage full or unavailable — ignore
  }
}

export function loadAutosave(): Project | null {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return null;
    return deserializeProject(raw);
  } catch {
    return null;
  }
}

export function clearAutosave(): void {
  localStorage.removeItem(AUTOSAVE_KEY);
}

export function hasAutosave(): boolean {
  return localStorage.getItem(AUTOSAVE_KEY) !== null;
}
