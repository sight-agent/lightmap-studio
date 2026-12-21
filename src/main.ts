import './styles.css';
import { DisplayApp } from './ui/displayApp';
import { EditorApp } from './ui/editorApp';

const root = document.getElementById('app');
if (!root) {
  throw new Error('Elemento #app non trovato nel DOM.');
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
