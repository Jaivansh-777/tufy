import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import './styles.css';
import { start } from './store.ts';

const theme = localStorage.getItem('theme'); if (theme === 'light' || theme === 'dark') void window.tufy.setTheme(theme);
const floating = location.hash === '#widget'; if (floating) document.documentElement.classList.add('floating');
start();
// Each window loads only its own code.
const View = floating ? (await import('./Widget.tsx')).Widget : (await import('./App.tsx')).App;
createRoot(document.getElementById('root')!).render(<StrictMode><View /></StrictMode>);
