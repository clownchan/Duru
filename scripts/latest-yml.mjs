// 자동 업데이트용 latest.yml을 만든다(electron-updater가 GitHub Release에서 읽는 파일).
import crypto from 'node:crypto';
import fs from 'node:fs';
const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const name = `Duru-Setup-${version}.exe`;
const buf = fs.readFileSync(`release/${name}`);
const sha512 = crypto.createHash('sha512').update(buf).digest('base64');
const yml = [
  `version: ${version}`,
  'files:',
  `  - url: ${name}`,
  `    sha512: ${sha512}`,
  `    size: ${buf.length}`,
  `path: ${name}`,
  `sha512: ${sha512}`,
  `releaseDate: '${new Date().toISOString()}'`,
  '',
].join('\n');
fs.writeFileSync('release/latest.yml', yml);
console.log('wrote release/latest.yml');
