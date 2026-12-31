import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';

const local = `${homedir()}/.blood/bin/blood`;
const compiler = process.env.BLOOD || (existsSync(local) ? local : 'blood');
mkdirSync('dist', { recursive: true });
execFileSync(compiler, ['build', 'viewer', '--target', 'wasm32', '--emit', 'cdylib', '--opt', 's', '-o', 'dist/viewer.wasm'], { stdio: 'inherit' });
const bytes = readFileSync('dist/viewer.wasm');
writeFileSync('dist/viewer.js', `export default "${bytes.toString('base64')}";\n`);
