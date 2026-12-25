// Zero-dependency script that copies strictly the live game files into www/ for Capacitor Android packaging.
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve('.');
const out = resolve('www');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

for (const item of ['index.html', 'styles.css', 'js', 'assets']) {
  cpSync(resolve(root, item), resolve(out, item), { recursive: true });
}

console.log('Copied index.html, styles.css, js/, and assets/ into www/');
