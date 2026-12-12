import { hydrateAuthAdapter } from './platform/auth';
import { shouldStartMockWorker } from './platform/environment';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { AppRouter } from './platform/router';
import App from './App';
import { AppProvider } from './state';
import { FocusProvider } from './focus';
import { CalculatorProvider } from './calculator';
import {InterfaceLanguageProvider,ui} from './i18n';
import 'katex/dist/katex.min.css';
import './styles.css';
async function start() {
  await hydrateAuthAdapter();
  if (shouldStartMockWorker(import.meta.env.VITE_API_MODE, window.location.protocol)) {
    const { worker } = await import('./api/mock');
    await worker.start({
      onUnhandledRequest: 'bypass',
      serviceWorker: { url: `${import.meta.env.BASE_URL}mockServiceWorker.js` },
      quiet: true,
    });
  }
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <AppRouter><InterfaceLanguageProvider><AppProvider>
        <FocusProvider><CalculatorProvider><App /></CalculatorProvider></FocusProvider>
      </AppProvider></InterfaceLanguageProvider></AppRouter>
    </React.StrictMode>,
  );
}
start().catch(error=>{document.getElementById('root')!.textContent=ui('未能啟動學習工作室：{0}。請重新整理頁面。',[error.message]);console.error(error)});
