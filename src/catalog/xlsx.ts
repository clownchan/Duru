// 큰 엑셀(xlsx) 파일을 메모리에 통째로 올리지 않고 한 행씩 읽는다(Node 전용).
// xlsx는 zip 안의 XML이다: 중앙 디렉터리에서 항목 위치를 찾고, 압축을 스트림으로 풀며 <row>를 하나씩 잘라 읽는다.
// 식약처 가공식품 DB(압축 200MB, 시트 XML 2.3GB)처럼 큰 파일을 위해 외부 라이브러리 없이 만든다.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { StringDecoder } from 'node:string_decoder';

interface ZipEntry { name: string; method: number; compSize: number; size: number; localOffset: number }

function readAt(fd: number, pos: number, len: number): Buffer {
  const b = Buffer.alloc(len);
  let off = 0;
  while (off < len) {
    const n = fs.readSync(fd, b, off, len - off, pos + off);
    if (n <= 0) break;
    off += n;
  }
  return off === len ? b : b.subarray(0, off);
}

export class XlsxError extends Error {}

function listZip(file: string): ZipEntry[] {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const tailLen = Math.min(size, 65557);
    const tail = readAt(fd, size - tailLen, tailLen);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new XlsxError('엑셀(xlsx) 파일이 아니거나 파일이 손상됐어요.');
    let count = tail.readUInt16LE(eocd + 10);
    let cdSize = tail.readUInt32LE(eocd + 12);
    let cdOff = tail.readUInt32LE(eocd + 16);
    // ZIP64
    if (cdOff === 0xffffffff || count === 0xffff) {
      const loc = eocd - 20;
      if (loc >= 0 && tail.readUInt32LE(loc) === 0x07064b50) {
        const z64 = Number(tail.readBigUInt64LE(loc + 8));
        const rec = readAt(fd, z64, 56);
        count = Number(rec.readBigUInt64LE(32));
        cdSize = Number(rec.readBigUInt64LE(40));
        cdOff = Number(rec.readBigUInt64LE(48));
      }
    }
    const cd = readAt(fd, cdOff, cdSize);
    const out: ZipEntry[] = [];
    let p = 0;
    for (let i = 0; i < count && p + 46 <= cd.length; i++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) break;
      const method = cd.readUInt16LE(p + 10);
      let compSize = cd.readUInt32LE(p + 20);
      let usize = cd.readUInt32LE(p + 24);
      const nameLen = cd.readUInt16LE(p + 28), extraLen = cd.readUInt16LE(p + 30), commentLen = cd.readUInt16LE(p + 32);
      let localOffset = cd.readUInt32LE(p + 42);
      const name = cd.toString('utf8', p + 46, p + 46 + nameLen);
      // ZIP64 extra
      let e = p + 46 + nameLen;
      const eEnd = e + extraLen;
      while (e + 4 <= eEnd) {
        const id = cd.readUInt16LE(e), len = cd.readUInt16LE(e + 2);
        if (id === 1) {
          let q = e + 4;
          if (usize === 0xffffffff) { usize = Number(cd.readBigUInt64LE(q)); q += 8; }
          if (compSize === 0xffffffff) { compSize = Number(cd.readBigUInt64LE(q)); q += 8; }
          if (localOffset === 0xffffffff) { localOffset = Number(cd.readBigUInt64LE(q)); q += 8; }
        }
        e += 4 + len;
      }
      out.push({ name, method, compSize, size: usize, localOffset });
      p = eEnd + commentLen;
    }
    return out;
  } finally {
    fs.closeSync(fd);
  }
}

/** zip 항목 하나를 문자열 조각으로 스트리밍한다. onBytes는 압축 기준 진행량(바이트). */
async function streamEntry(file: string, e: ZipEntry, onText: (s: string) => void | false, onBytes?: (n: number) => void): Promise<void> {
  const fd = fs.openSync(file, 'r');
  let start: number;
  try {
    const lh = readAt(fd, e.localOffset, 30);
    if (lh.readUInt32LE(0) !== 0x04034b50) throw new XlsxError('엑셀 파일 구조를 읽을 수 없어요.');
    start = e.localOffset + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
  } finally { fs.closeSync(fd); }
  if (e.compSize === 0) return;
  const src = fs.createReadStream(file, { start, end: start + e.compSize - 1, highWaterMark: 1 << 20 });
  if (onBytes) src.on('data', (b) => onBytes((b as Buffer).length));
  const stream = e.method === 8 ? src.pipe(zlib.createInflateRaw({ chunkSize: 1 << 20 })) : e.method === 0 ? src : null;
  if (!stream) throw new XlsxError('지원하지 않는 압축 방식이에요.');
  const dec = new StringDecoder('utf8');
  let stopped = false;
  try {
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      if (onText(dec.write(chunk)) === false) { stopped = true; break; }
    }
    if (!stopped) onText(dec.end());
  } finally {
    src.destroy();
    if (stream !== src) (stream as NodeJS.ReadableStream & { destroy(): void }).destroy();
  }
}

async function readEntryText(file: string, e: ZipEntry): Promise<string> {
  const parts: string[] = [];
  await streamEntry(file, e, (s) => { parts.push(s); });
  return parts.join('');
}

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export function unescapeXml(s: string): string {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, k: string) =>
    k[0] === '#' ? String.fromCodePoint(k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10)) : ENT[k]);
}
/** Excel이 XML에 못 넣는 문자를 _x000D_ 꼴로 적은 것을 되돌린다. */
const unescapeOoxml = (s: string) => (s.indexOf('_x') < 0 ? s : s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16))));

/** <si> 안의 텍스트: <t>들을 이어 붙이되 발음 표기(<rPh>)는 뺀다. */
function siText(si: string): string {
  const body = si.indexOf('<rPh') >= 0 ? si.replace(/<rPh[\s\S]*?<\/rPh>/g, '') : si;
  let out = '';
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) out += m[1];
  return unescapeOoxml(unescapeXml(out));
}

async function readSharedStrings(file: string, e: ZipEntry | undefined): Promise<string[]> {
  if (!e) return [];
  const out: string[] = [];
  let buf = '';
  await streamEntry(file, e, (s) => {
    buf += s;
    let p = 0;
    for (;;) {
      const a = buf.indexOf('<si', p);
      if (a < 0) break;
      // <si/> (빈 문자열)
      const selfClose = buf.startsWith('<si/>', a);
      if (selfClose) { out.push(''); p = a + 5; continue; }
      const b = buf.indexOf('</si>', a);
      if (b < 0) { p = a; break; }
      out.push(siText(buf.slice(a, b)));
      p = b + 5;
    }
    buf = buf.slice(p);
  });
  return out;
}

export function colIndex(ref: string): number {
  let n = 0;
  for (let i = 0; i < ref.length; i++) {
    const c = ref.charCodeAt(i);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
  }
  return n - 1;
}

export interface SheetInfo { name: string; path: string }

function resolveSheets(workbook: string, rels: string): SheetInfo[] {
  const relMap = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = /\bId="([^"]+)"/.exec(m[1])?.[1];
    const target = /\bTarget="([^"]+)"/.exec(m[1])?.[1];
    if (id && target) relMap.set(id, target.startsWith('/') ? target.slice(1) : `xl/${target}`.replace(/xl\/\.\.\//, ''));
  }
  const out: SheetInfo[] = [];
  for (const m of workbook.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const name = unescapeXml(/\bname="([^"]*)"/.exec(m[1])?.[1] ?? '');
    const rid = /\br:id="([^"]+)"/.exec(m[1])?.[1] ?? /\bid="([^"]+)"/.exec(m[1])?.[1];
    const p = rid ? relMap.get(rid) : undefined;
    if (p) out.push({ name, path: p });
  }
  return out;
}

export interface ReadOptions {
  /** 읽을 시트 이름(없으면 첫 시트) */
  sheet?: string;
  /** 진행률(0~1) */
  onProgress?: (ratio: number) => void;
  /** 행 콜백에서 false를 돌려주면 멈춘다 */
}

/**
 * 첫 시트(또는 지정 시트)의 행을 위에서부터 차례로 넘긴다. row는 열 번호(0부터) 위치에 문자열을 담은 배열이다.
 * 숫자 셀은 원문 문자열 그대로(예: '1.20'), 빈 셀은 ''.
 */
export async function readXlsxRows(file: string, onRow: (row: string[], rowNumber: number) => void | false, opts: ReadOptions = {}): Promise<{ sheets: string[]; sheet: string }> {
  const entries = listZip(file);
  const byName = new Map(entries.map((e) => [e.name, e]));
  const wb = byName.get('xl/workbook.xml');
  const wbr = byName.get('xl/_rels/workbook.xml.rels');
  if (!wb || !wbr) throw new XlsxError('엑셀(xlsx) 통합문서가 아니에요.');
  const sheets = resolveSheets(await readEntryText(file, wb), await readEntryText(file, wbr));
  const target = opts.sheet ? sheets.find((s) => s.name === opts.sheet) : sheets[0];
  if (!target) throw new XlsxError(opts.sheet ? `‘${opts.sheet}’ 시트를 찾지 못했어요.` : '시트가 없어요.');
  const sheetEntry = byName.get(target.path);
  if (!sheetEntry) throw new XlsxError('시트 데이터를 찾지 못했어요.');
  const shared = await readSharedStrings(file, byName.get('xl/sharedStrings.xml'));

  let buf = '';
  let done = 0;
  let stop = false;
  let lastP = -1;
  const total = sheetEntry.compSize || 1;
  const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  const parseRow = (xml: string): { r: number; cells: string[] } => {
    const rAttr = /^<row\b[^>]*?\br="(\d+)"/.exec(xml);
    const cells: string[] = [];
    cellRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    let next = 0;
    while ((m = cellRe.exec(xml))) {
      const attrs = m[1];
      const inner = m[2];
      const ref = /\br="([A-Z]+)\d*"/.exec(attrs)?.[1];
      const idx = ref ? colIndex(ref) : next;
      next = idx + 1;
      if (inner == null) continue;
      const t = /\bt="([^"]+)"/.exec(attrs)?.[1];
      let val = '';
      if (t === 'inlineStr') val = siText(inner);
      else {
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
        if (v == null) val = '';
        else if (t === 's') val = shared[Number(v)] ?? '';
        else if (t === 'str' || t === 'e') val = unescapeOoxml(unescapeXml(v));
        else if (t === 'b') val = v === '1' ? 'TRUE' : 'FALSE';
        else val = v;
      }
      while (cells.length < idx) cells.push('');
      cells[idx] = val;
    }
    return { r: rAttr ? Number(rAttr[1]) : -1, cells };
  };
  let rowNo = 0;
  await streamEntry(file, sheetEntry, (s) => {
    buf += s;
    let p = 0;
    for (;;) {
      const a = buf.indexOf('<row', p);
      if (a < 0) { p = Math.max(p, buf.length - 5); break; }
      const gt = buf.indexOf('>', a);
      if (gt < 0) { p = a; break; }
      if (buf[gt - 1] === '/') { p = gt + 1; rowNo++; continue; } // 빈 행 <row .../>
      const b = buf.indexOf('</row>', gt);
      if (b < 0) { p = a; break; }
      const { r, cells } = parseRow(buf.slice(a, b));
      rowNo = r > 0 ? r : rowNo + 1;
      p = b + 6;
      if (onRow(cells, rowNo) === false) { stop = true; break; }
    }
    buf = buf.slice(p);
    if (stop) return false;
  }, (n) => {
    done += n;
    const ratio = Math.min(1, done / total);
    if (opts.onProgress && ratio - lastP >= 0.01) { lastP = ratio; opts.onProgress(ratio); }
  });
  return { sheets: sheets.map((s) => s.name), sheet: target.name };
}
