import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/source-sans-3/400.css';
import '@fontsource/source-sans-3/600.css';
import '@fontsource/source-code-pro/400.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/app.css';
import App from './App.jsx';
import { start } from './data/relay.js';

start();
createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>);
