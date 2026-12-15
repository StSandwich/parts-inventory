/* 元件库存 · GET /api/parts（Vercel Node Serverless Function，零依赖） */
'use strict';

const fs = require('fs');
const path = require('path');

const CACHE_CONTROL = 'public, max-age=0, s-maxage=60';
const ALLOW_METHODS = 'GET, HEAD, OPTIONS';
const CORS_HEADERS = 'Content-Type, Accept';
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

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', ALLOW_METHODS);
  res.setHeader('Access-Control-Allow-Headers', CORS_HEADERS);
}

function sendJson(res, statusCode, body, isHead) {
  const payload = JSON.stringify(body);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', CACHE_CONTROL);
  setCorsHeaders(res);
  if (isHead) {
    res.end();
    return;
  }
  res.end(payload);
}

function sendNoContent(res) {
  res.statusCode = 204;
  res.setHeader('Cache-Control', CACHE_CONTROL);
  res.setHeader('Allow', ALLOW_METHODS);
  setCorsHeaders(res);
  res.end();
}

function loadParts() {
  const raw = fs.readFileSync(path.join(process.cwd(), 'data/parts.json'), 'utf8');
  const data = JSON.parse(raw);
  if (!data || !Array.isArray(data.parts)) {
    throw new Error('data/parts.json 缺少 parts 数组');
  }
  return data.parts;
}

function getSearchParams(req) {
  const url = req && typeof req.url === 'string' ? req.url : '/';
  try {
    return new URL(url, 'http://localhost').searchParams;
  } catch (_) {
    // 极端情况下 req.url 不是合法 URL，退回到 Vercel 预解析的 req.query
    const params = new URLSearchParams();
    const query = req && req.query && typeof req.query === 'object' ? req.query : {};
    for (const [key, value] of Object.entries(query)) {
      if (Array.isArray(value)) params.set(key, String(value[0] ?? ''));
      else if (value != null) params.set(key, String(value));
    }
    return params;
  }
}

function parseNonNegativeInt(value, fallback) {
  if (value == null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.floor(n);
}

function toNumber(value) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function text(value) {
  return value == null ? '' : String(value);
}

function compareParts(a, b) {
  const categoryA = text(a.category);
  const categoryB = text(b.category);
  if (categoryA !== categoryB) return categoryA.localeCompare(categoryB);
  return text(a.name).localeCompare(text(b.name));
}

function toLean(part) {
  const qty = toNumber(part.qty);
  const used = toNumber(part.used);
  const lean = {};
  for (const field of LEAN_FIELDS) {
    if (field === 'avail') {
      lean.avail = qty - used;
    } else if (field === 'qty') {
      lean.qty = qty;
    } else if (field === 'used') {
      lean.used = used;
    } else {
      lean[field] = part[field] != null ? part[field] : '';
    }
  }
  return lean;
}

function handler(req, res) {
  const method = req && req.method ? String(req.method).toUpperCase() : 'GET';

  if (method === 'OPTIONS') {
    sendNoContent(res);
    return;
  }

  if (method !== 'GET' && method !== 'HEAD') {
    res.setHeader('Allow', ALLOW_METHODS);
    sendJson(res, 405, { error: 'method not allowed' }, false);
    return;
  }

  const isHead = method === 'HEAD';
  let parts;
  try {
    parts = loadParts();
  } catch (err) {
    sendJson(res, 500, { error: 'data unavailable' }, isHead);
    return;
  }

  const params = getSearchParams(req);
  const q = text(params.get('q')).trim().toLowerCase();
  const terms = q ? q.split(/\s+/).filter(Boolean) : [];
  const category = params.has('category') ? text(params.get('category')).trim() : '';
  const pkg = params.has('package') ? text(params.get('package')).trim() : '';
  const inStock = params.get('in_stock') === '1';
  const hasLocation = params.get('has_location') === '1';

  const rawLimit = params.get('limit');
  let limit = parseNonNegativeInt(rawLimit, 50);
  if (limit === 0) limit = 50;
  if (limit > 200) limit = 200;

  const offset = parseNonNegativeInt(params.get('offset'), 0);
  const fields = params.get('fields') === 'full' ? 'full' : 'lean';

  const filtered = parts.filter((part) => {
    if (!part || typeof part !== 'object') return false;

    if (category && text(part.category).trim() !== category) return false;
    if (pkg && text(part.package).trim() !== pkg) return false;
    if (inStock) {
      const avail = toNumber(part.qty) - toNumber(part.used);
      if (!(avail > 0)) return false;
    }
    if (hasLocation && text(part.location).trim() === '') return false;

    if (terms.length > 0) {
      const haystack = [
        part.name,
        part.mpn,
        part.lcsc,
        part.package,
        part.brand,
        part.notes,
      ]
        .map(text)
        .join('\n')
        .toLowerCase();
      for (const term of terms) {
        if (!haystack.includes(term)) return false;
      }
    }

    return true;
  });

  filtered.sort(compareParts);

  const total = filtered.length;
  const page = filtered.slice(offset, offset + limit);
  const output = fields === 'full' ? page : page.map(toLean);

  sendJson(res, 200, {
    count: output.length,
    total,
    offset,
    limit,
    parts: output,
  }, isHead);
}

module.exports = handler;
module.exports.default = handler;
