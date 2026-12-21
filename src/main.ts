import './styles.css';
import { initPwa } from './pwa/registerSW';
import { DisplayApp } from './ui/displayApp';
import { EditorApp } from './ui/editorApp';

initPwa();

const root = document.getElementById('app');
if (!root) {
  throw new Error('Root element #app not found in DOM.');
}

const params = new URLSearchParams(window.location.search);
const mode = params.get('mode');

if (mode === 'display') {
  const displayApp = new DisplayApp(root);
  displayApp.mount();
} else {
  const editorApp = new EditorApp(root);
  editorApp.mount();
}
