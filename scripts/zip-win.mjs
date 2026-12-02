// win-unpacked 폴더를 포터블 zip으로 묶는다.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const out = path.resolve(`release/Duru-${pkg.version}-win-x64-portable.zip`);
fs.rmSync(out, { force: true });
execFileSync('zip', ['-qr', out, '.'], { cwd: 'release/win-unpacked', stdio: 'inherit' });
console.log('zipped', out);
