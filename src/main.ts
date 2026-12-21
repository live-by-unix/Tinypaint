import './style.css';
import { Editor } from './editor/editor';
import { initUI } from './ui/ui';
import { newProject } from './storage';

const params = new URLSearchParams(location.search);
const w = Math.min(1024, Math.max(1, parseInt(params.get('w') || '64', 10) || 64));
const h = Math.min(1024, Math.max(1, parseInt(params.get('h') || '64', 10) || 64));
const project = newProject(w, h);
project.name = params.get('name') || 'Untitled';

const editor = new Editor(project);
initUI(editor);

// Debug/testing handle (used by the e2e suite and demos)
(window as unknown as { __tinypaint: { editor: Editor } }).__tinypaint = { editor };

// PWA service worker (offline support)
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => { /* offline still works via cache after first visit */ });
  });
}
