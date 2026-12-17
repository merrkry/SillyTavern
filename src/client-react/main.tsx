import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { initLibraryShims } from './compat/lib.js';
import './styles.css';

initLibraryShims();

const rootEl = document.getElementById('root');
if (rootEl) {
    createRoot(rootEl).render(<App />);
}
