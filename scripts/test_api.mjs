#!/usr/bin/env node
/* 元件库存 · 零依赖 API 断言脚本（Node 内置模块，mock req/res）
 * 运行：node scripts/test_api.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

const listHandler = require(path.join(ROOT, 'api', 'parts.js'));
const itemHandler = require(path.join(ROOT, 'api', 'parts', '[id].js'));

const DATA_PATH = path.join(ROOT, 'data', 'parts.json');
const rawData = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
const ALL_PARTS = rawData.parts;
const TOTAL = ALL_PARTS.length;
const BY_ID = new Map(ALL_PARTS.map((part) => [part.id, part]));

const LEAN_FIELDS = [
  'id',
  'lcsc',
  'mpn',
  'name',
  'package',
  'category',
  'qty',
  'used',
  'avail',
  'location',
  'brand',
];
const ALLOW = 'GET, HEAD, OPTIONS';
const CACHE_CONTROL = 'public, max-age=0, s-maxage=60';

let assertionCount = 0;

function ok(condition, message) {
  assertionCount += 1;
  if (!condition) throw new Error(message || 'assertion failed');
}

function eq(actual, expected, message) {
  assertionCount += 1;
  assert.deepStrictEqual(actual, expected, message);
}

function makeReq({ method = 'GET', url = '/api/parts', query } = {}) {
  const req = { method, url };
  if (query !== undefined) req.query = query;
  return req;
}

function makeRes() {
  const headers = {};
  return {
    statusCode: 200,
    body: '',
    ended: false,
    headers,
    setHeader(name, value) {
      headers[String(name).toLowerCase()] = String(value);
    },
    getHeader(name) {
      return headers[String(name).toLowerCase()];
    },
    end(chunk) {
      if (chunk !== undefined) this.body = String(chunk);
      this.ended = true;
    },
  };
}

function call(handler, options = {}) {
  const req = makeReq(options);
  const res = makeRes();
  handler(req, res);
  return res;
}

function bodyOf(res) {
  return res.body === '' ? null : JSON.parse(res.body);
}

function idsOf(res) {
  return bodyOf(res).parts.map((part) => part.id);
}

function searchableText(part) {
  return [part.name, part.mpn, part.lcsc, part.package, part.brand, part.notes]
    .map((value) => (value == null ? '' : String(value)))
    .join('\n')
    .toLowerCase();
}

function expectedIds({ terms = [], category = '', pkg = '', inStock = false, hasLocation = false } = {}) {
  return ALL_PARTS.filter((part) => {
    const cat = part.category == null ? '' : String(part.category).trim();
    const p = part.package == null ? '' : String(part.package).trim();
    if (category && cat !== category) return false;
    if (pkg && p !== pkg) return false;
    if (inStock && !(Number(part.qty) - Number(part.used) > 0)) return false;
    if (hasLocation && (part.location == null ? '' : String(part.location).trim()) === '') return false;
    if (terms.length > 0) {
      const hay = searchableText(part);
      if (!terms.every((term) => hay.includes(term))) return false;
    }
    return true;
  })
    .map((part) => part.id)
    .sort();
}

function sortedIds(ids) {
  return [...ids].sort();
}

function fixturePart(overrides = {}) {
  return {
    id: 'T0',
    lcsc: '',
    brand: '',
    mpn: 'MPN',
    package: 'P',
    name: 'Fixture',
    category: 'A',
    qty: 1,
    used: 0,
    unit_price: 0,
    paid_unit: 0,
    paid_total: 0,
    location: '',
    order_no: '',
    order_date: '',
    notes: '',
    ...overrides,
  };
}

function withTempCwd(init, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parts-inventory-test-'));
  const previous = process.cwd();
  try {
    if (init !== undefined) {
      fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
      const raw = typeof init === 'string' ? init : JSON.stringify(init);
      fs.writeFileSync(path.join(dir, 'data', 'parts.json'), raw);
    }
    process.chdir(dir);
    return fn();
  } finally {
    process.chdir(previous);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

// ---------- 静态配置与数据基线 ----------

test('数据基线：schema/字段/id 唯一', () => {
  eq(rawData.schema, 1, 'schema 应为 1');
  ok(/^\d{4}-\d{2}-\d{2}$/.test(rawData.updated_at), 'updated_at 应为 YYYY-MM-DD');
  ok(Array.isArray(ALL_PARTS) && TOTAL > 0, 'parts 应为非空数组');
  eq(new Set(ALL_PARTS.map((part) => part.id)).size, TOTAL, 'id 应唯一');
  ok(BY_ID.has('P0001'), '应包含 P0001');
});

test('vercel.json：includeFiles 与 /llm.txt、/api/parts/ rewrite', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  eq(cfg.functions['api/**/*.js'].includeFiles, 'data/parts.json');
  ok(Array.isArray(cfg.rewrites), 'rewrites 应为数组');
  const has = (source, destination) =>
    cfg.rewrites.some((r) => r.source === source && r.destination === destination);
  ok(has('/llm.txt', '/llms.txt'), '/llm.txt 应 rewrite 到 /llms.txt');
  ok(has('/api/parts/', '/api/parts'), '/api/parts/ 应 rewrite 到 /api/parts');
  ok(fs.existsSync(path.join(ROOT, 'robots.txt')), 'robots.txt 应存在');
  ok(fs.existsSync(path.join(ROOT, '404.html')), '404.html 应存在');
});

// ---------- B 组：列表 API ----------

test('B 默认响应：200、lean 字段、排序、响应头', () => {
  const res = call(listHandler, { url: '/api/parts' });
  eq(res.statusCode, 200);
  eq(res.getHeader('content-type'), 'application/json; charset=utf-8');
  eq(res.getHeader('cache-control'), CACHE_CONTROL);
  eq(res.getHeader('access-control-allow-origin'), '*');
  eq(res.getHeader('access-control-allow-methods'), ALLOW);
  const body = bodyOf(res);
  eq(body.total, TOTAL);
  eq(body.offset, 0);
  eq(body.limit, 50);
  eq(body.count, Math.min(TOTAL, 50));
  eq(body.parts.length, body.count);
  eq(Object.keys(body.parts[0]), LEAN_FIELDS, 'lean 字段应完整且顺序一致');
  ok(!('unit_price' in body.parts[0]) && !('notes' in body.parts[0]), 'lean 不应包含完整字段');
  ok(
    body.parts.every((part) => part.avail === part.qty - part.used),
    'avail 应等于 qty - used'
  );
});

test('B q：中文 URL 编码、+ 空格、大小写、多词 AND、空值、无匹配、特殊字符', () => {
  let res = call(listHandler, { url: '/api/parts?q=%E7%94%B5%E9%98%BB&limit=200' });
  eq(res.statusCode, 200);
  eq(sortedIds(idsOf(res)), sortedIds(expectedIds({ terms: ['电阻'] })));
  ok(idsOf(res).includes('P0001'), 'q=电阻 应命中 P0001');

  res = call(listHandler, { url: '/api/parts?q=0603+10k&limit=200' });
  eq(sortedIds(idsOf(res)), sortedIds(expectedIds({ terms: ['0603', '10k'] })));
  ok(idsOf(res).length > 0, 'q=0603+10k 应至少命中一条');

  res = call(listHandler, { url: '/api/parts?q=rcA034&limit=200' });
  ok(idsOf(res).includes('P0002'), 'q 应不区分大小写并匹配 mpn');

  res = call(listHandler, { url: '/api/parts?q=%E4%BC%98%E4%BF%A1&limit=200' });
  ok(idsOf(res).includes('P0013') && idsOf(res).includes('P0014') && idsOf(res).includes('P0015'), 'q 应匹配 notes');

  res = call(listHandler, { url: '/api/parts?q=0603%20%E7%94%B5%E9%98%BB&limit=200' });
  eq(sortedIds(idsOf(res)), sortedIds(expectedIds({ terms: ['0603', '电阻'] })), '多词应按 AND 匹配');

  res = call(listHandler, { url: '/api/parts?q=' });
  eq(bodyOf(res).total, TOTAL, '空 q 不过滤');
  res = call(listHandler, { url: '/api/parts?q=%20%20+' });
  eq(bodyOf(res).total, TOTAL, '纯空格 q 不过滤');

  res = call(listHandler, { url: '/api/parts?q=zzz-no-such-term' });
  eq(res.statusCode, 200);
  eq(bodyOf(res), { count: 0, total: 0, offset: 0, limit: 50, parts: [] });

  res = call(listHandler, { url: '/api/parts?q=%26%25%23%3F' });
  eq(res.statusCode, 200);
  eq(bodyOf(res).total, 0);
});

test('B category/package：精确匹配、去首尾空格、区分大小写', () => {
  let res = call(listHandler, { url: '/api/parts?category=%E7%94%B5%E9%98%BB&limit=200' });
  eq(sortedIds(idsOf(res)), sortedIds(expectedIds({ category: '电阻' })));
  ok(idsOf(res).length > 0);

  res = call(listHandler, { url: '/api/parts?category=%20%E7%94%B5%E9%98%BB%20&limit=200' });
  eq(sortedIds(idsOf(res)), sortedIds(expectedIds({ category: '电阻' })), 'category 应 trim');

  res = call(listHandler, { url: '/api/parts?category=MCU&limit=200' });
  eq(sortedIds(idsOf(res)), sortedIds(expectedIds({ category: 'MCU' })));
  res = call(listHandler, { url: '/api/parts?category=mcu&limit=200' });
  eq(bodyOf(res).total, 0, 'category 应区分大小写');

  res = call(listHandler, { url: '/api/parts?package=0603&limit=200' });
  eq(sortedIds(idsOf(res)), sortedIds(expectedIds({ pkg: '0603' })));
  res = call(listHandler, { url: '/api/parts?package=%20QFN-16%20&limit=200' });
  eq(bodyOf(res).parts.map((p) => p.id), ['P0018'], 'package 应 trim 且精确匹配');

  res = call(listHandler, {
    url: '/api/parts?category=%E7%94%B5%E9%98%BB&package=0603&in_stock=1&limit=200',
  });
  eq(sortedIds(idsOf(res)), sortedIds(expectedIds({ category: '电阻', pkg: '0603', inStock: true })));
});

test('B limit/offset：0、负数、浮点、非数字、超大、越界 offset', () => {
  let res = call(listHandler, { url: '/api/parts?limit=5' });
  eq([bodyOf(res).count, bodyOf(res).total, bodyOf(res).offset, bodyOf(res).limit], [5, TOTAL, 0, 5]);

  const baseline = idsOf(call(listHandler, { url: '/api/parts?limit=200' }));
  res = call(listHandler, { url: '/api/parts?limit=2&offset=3' });
  eq(idsOf(res), baseline.slice(3, 5));
  eq([bodyOf(res).offset, bodyOf(res).limit], [3, 2]);

  res = call(listHandler, { url: `/api/parts?offset=${TOTAL - 1}` });
  eq(bodyOf(res).count, 1);
  eq(bodyOf(res).offset, TOTAL - 1);

  res = call(listHandler, { url: `/api/parts?offset=${TOTAL + 50}` });
  eq([bodyOf(res).count, bodyOf(res).total, bodyOf(res).offset], [0, TOTAL, TOTAL + 50]);
  eq(bodyOf(res).parts, []);

  for (const value of ['0', '-5', 'abc', '']) {
    res = call(listHandler, { url: `/api/parts?limit=${value}` });
    eq(bodyOf(res).limit, 50, `limit=${value} 应回退 50`);
  }

  res = call(listHandler, { url: '/api/parts?limit=999' });
  eq(bodyOf(res).limit, 200, 'limit 应夹到 200');
  res = call(listHandler, { url: '/api/parts?limit=2.9' });
  eq(bodyOf(res).limit, 2, 'limit 浮点应向下取整');

  for (const value of ['-3', 'abc', '']) {
    res = call(listHandler, { url: `/api/parts?offset=${value}` });
    eq(bodyOf(res).offset, 0, `offset=${value} 应回退 0`);
  }
  res = call(listHandler, { url: '/api/parts?offset=3.9' });
  eq(bodyOf(res).offset, 3, 'offset 浮点应向下取整');
});

test('B fields：未知值回退 lean；lean 与 full 同名字段一致（除 avail）', () => {
  const leanRes = call(listHandler, { url: '/api/parts?limit=200' });
  const fullRes = call(listHandler, { url: '/api/parts?limit=200&fields=full' });
  const unknownRes = call(listHandler, { url: '/api/parts?limit=200&fields=bogus' });

  eq(idsOf(leanRes), idsOf(fullRes), 'lean 与 full 排序/条数应一致');
  eq(bodyOf(unknownRes), bodyOf(leanRes), '未知 fields 应回退 lean');

  const fullParts = bodyOf(fullRes).parts;
  ok(fullParts.every((part) => !('avail' in part)), 'full 不应包含计算字段 avail');
  eq(fullParts.length, TOTAL);

  for (const fullPart of fullParts) {
    const rawPart = BY_ID.get(fullPart.id);
    eq(fullPart, rawPart, `${fullPart.id} full 应与 data/parts.json 完全一致`);
  }

  for (const leanPart of bodyOf(leanRes).parts) {
    const rawPart = BY_ID.get(leanPart.id);
    for (const field of LEAN_FIELDS) {
      if (field === 'avail') continue;
      const expected = rawPart[field] == null ? '' : rawPart[field];
      eq(leanPart[field], expected, `${leanPart.id}.${field} 应与 full 一致`);
    }
    eq(leanPart.avail, rawPart.qty - rawPart.used, `${leanPart.id}.avail 应正确`);
  }
});

test('B in_stock / has_location：仅 1 生效，其余值忽略（临时夹具）', () => {
  const fixture = {
    schema: 1,
    updated_at: '2026-01-01',
    parts: [
      fixturePart({ id: 'T1', name: '可用有位置', qty: 10, used: 0, location: 'A1' }),
      fixturePart({ id: 'T2', name: '用完无位置', qty: 5, used: 5, location: '' }),
      fixturePart({ id: 'T3', name: '剩余有位置', qty: 8, used: 2, location: 'B2' }),
      fixturePart({ id: 'T4', name: '超用无位置', qty: 2, used: 5, location: '' }),
    ],
  };

  withTempCwd(fixture, () => {
    let res = call(listHandler, { url: '/api/parts?in_stock=1' });
    eq(bodyOf(res).parts.map((p) => p.id).sort(), ['T1', 'T3']);

    for (const value of ['0', 'false', 'true', '2', '']) {
      res = call(listHandler, { url: `/api/parts?in_stock=${value}` });
      eq(bodyOf(res).total, 4, `in_stock=${value} 应忽略`);
    }

    res = call(listHandler, { url: '/api/parts?has_location=1' });
    eq(bodyOf(res).parts.map((p) => p.id).sort(), ['T1', 'T3']);

    for (const value of ['0', 'false', 'true', '2', '']) {
      res = call(listHandler, { url: `/api/parts?has_location=${value}` });
      eq(bodyOf(res).total, 4, `has_location=${value} 应忽略`);
    }

    res = call(listHandler, { url: '/api/parts?in_stock=1&has_location=1' });
    eq(bodyOf(res).parts.map((p) => p.id).sort(), ['T1', 'T3']);

    res = call(listHandler, { url: '/api/parts?limit=200' });
    const t3 = bodyOf(res).parts.find((p) => p.id === 'T3');
    eq(t3.avail, 6, 'avail = qty - used');
    const t4 = bodyOf(res).parts.find((p) => p.id === 'T4');
    ok(t4.avail < 0, '超用条目 avail 保留负值以便 agent 判断');
  });
});

test('B 方法 / CORS / OPTIONS / HEAD', () => {
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
    const res = call(listHandler, { method, url: '/api/parts' });
    eq(res.statusCode, 405, `${method} 应 405`);
    eq(res.getHeader('allow'), ALLOW);
    eq(res.getHeader('access-control-allow-origin'), '*');
    eq(bodyOf(res), { error: 'method not allowed' });
  }

  let res = call(listHandler, { method: 'OPTIONS', url: '/api/parts' });
  eq(res.statusCode, 204);
  eq(res.body, '');
  eq(res.getHeader('allow'), ALLOW);
  eq(res.getHeader('access-control-allow-origin'), '*');
  eq(res.getHeader('access-control-allow-methods'), ALLOW);
  ok(res.getHeader('access-control-allow-headers'));

  res = call(listHandler, { method: 'HEAD', url: '/api/parts' });
  eq(res.statusCode, 200);
  eq(res.body, '', 'HEAD 不应返回 body');
  eq(res.getHeader('content-type'), 'application/json; charset=utf-8');
  eq(res.getHeader('access-control-allow-origin'), '*');
});

test('B 数据缺失 / 坏 JSON / 缺 parts 时 500 不泄露路径或堆栈', () => {
  for (const init of [undefined, '{bad json', { schema: 1, updated_at: '2026-01-01' }]) {
    withTempCwd(init, () => {
      const res = call(listHandler, { url: '/api/parts' });
      eq(res.statusCode, 500);
      eq(bodyOf(res), { error: 'data unavailable' });
      eq(res.getHeader('access-control-allow-origin'), '*');
      ok(!res.body.includes('parts.json') && !res.body.includes('Error'), '响应不应含路径/堆栈');
    });
  }
});

// ---------- C 组：单条接口 ----------

test('C 单条命中：完整对象、忽略查询参数、URL 编码 id', () => {
  let res = call(itemHandler, { url: '/api/parts/P0001' });
  eq(res.statusCode, 200);
  eq(res.getHeader('content-type'), 'application/json; charset=utf-8');
  eq(res.getHeader('cache-control'), CACHE_CONTROL);
  eq(res.getHeader('access-control-allow-origin'), '*');
  eq(bodyOf(res), { part: BY_ID.get('P0001') });

  res = call(itemHandler, { url: '/api/parts/P0001?fields=lean' });
  eq(res.statusCode, 200);
  eq(bodyOf(res), { part: BY_ID.get('P0001') }, '单条接口应忽略 fields 等查询参数');

  res = call(itemHandler, { url: '/api/parts/%50%30%30%30%31' });
  eq(res.statusCode, 200);
  eq(bodyOf(res).part.id, 'P0001');

  res = call(itemHandler, { url: '/api/parts/P0001/' });
  eq(res.statusCode, 200, 'id 后单个尾部斜杠仍可命中');
});

test('C 未命中：大小写敏感、未知 id、无 id、额外路径段、非法编码', () => {
  for (const url of [
    '/api/parts/p0001',
    '/api/parts/P9999',
    '/api/parts/',
    '/api/parts',
    '/api/parts/P0001/foo',
    '/api/parts/%E0%A4%A',
  ]) {
    const res = call(itemHandler, { url });
    eq(res.statusCode, 404, `${url} 应 404`);
    eq(bodyOf(res), { error: 'not found' });
    eq(res.getHeader('access-control-allow-origin'), '*');
  }
});

test('C 查询参数 id：数组取首项、重复取首项', () => {
  let res = call(itemHandler, {
    url: '/api/parts',
    query: { id: ['P0001', 'P0002'] },
  });
  eq(res.statusCode, 200);
  eq(bodyOf(res).part.id, 'P0001');

  res = call(itemHandler, { url: '/api/parts?', query: { id: [] } });
  eq(res.statusCode, 404);

  res = call(itemHandler, {
    url: '/api/parts',
    query: { id: ['P0002', 'P0001'] },
  });
  eq(res.statusCode, 200);
  eq(bodyOf(res).part.id, 'P0002');
});

test('C 方法 / CORS / OPTIONS / HEAD / 坏数据', () => {
  for (const method of ['POST', 'PUT', 'DELETE']) {
    const res = call(itemHandler, { method, url: '/api/parts/P0001' });
    eq(res.statusCode, 405, `${method} 应 405`);
    eq(res.getHeader('allow'), ALLOW);
    eq(res.getHeader('access-control-allow-origin'), '*');
    eq(bodyOf(res), { error: 'method not allowed' });
  }

  let res = call(itemHandler, { method: 'OPTIONS', url: '/api/parts/P0001' });
  eq(res.statusCode, 204);
  eq(res.body, '');
  eq(res.getHeader('allow'), ALLOW);
  eq(res.getHeader('access-control-allow-origin'), '*');

  res = call(itemHandler, { method: 'HEAD', url: '/api/parts/P0001' });
  eq(res.statusCode, 200);
  eq(res.body, '');
  eq(res.getHeader('access-control-allow-origin'), '*');

  res = call(itemHandler, { method: 'HEAD', url: '/api/parts/NOPE' });
  eq(res.statusCode, 404);
  eq(res.body, '');

  withTempCwd(undefined, () => {
    res = call(itemHandler, { url: '/api/parts/P0001' });
    eq(res.statusCode, 500);
    eq(bodyOf(res), { error: 'data unavailable' });
    eq(res.getHeader('access-control-allow-origin'), '*');
  });
});

// ---------- 执行 ----------

let failed = 0;
for (const { name, fn } of tests) {
  try {
    fn();
    console.log(`✓ ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`✗ ${name}`);
    console.error(err && err.stack ? err.stack : String(err));
  }
}

if (failed > 0) {
  console.error(`\n失败：${failed} / ${tests.length} 组测试未通过`);
  process.exitCode = 1;
} else {
  console.log(`\n全部通过：${tests.length} 组测试，${assertionCount} 条断言`);
}
