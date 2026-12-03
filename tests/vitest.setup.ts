import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

if (!('__APP_VERSION__' in globalThis)) {
  const pkg = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')) as { version: string };
  Object.defineProperty(globalThis, '__APP_VERSION__', {
    value: pkg.version,
    configurable: true,
    writable: true,
  });
}
