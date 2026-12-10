// Radium — entry point.
import { App } from './app.js';

const app = new App();
app.start().catch((e) => {
  console.error(e);
  const p = document.createElement('p');
  p.className = 'noscript';
  p.textContent = 'Radium could not start: ' + e.message;
  document.body.append(p);
});
// handy for debugging from the console
window.radium = app;
