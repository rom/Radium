// Radium — entry point.
import { App } from './app.js';
import { t } from './i18n.js';

const app = new App();
app.start().catch((e) => {
  console.error(e);
  const p = document.createElement('p');
  p.className = 'noscript';
  p.textContent = t('Radium could not start: {error}', { error: e.message });
  document.body.append(p);
});
// handy for debugging from the console
window.radium = app;
