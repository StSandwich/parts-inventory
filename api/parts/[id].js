/* 元件库存 · GET /api/parts/:id（Vercel Node Serverless Function，零依赖） */
'use strict';

const fs = require('fs');
const path = require('path');

const CACHE_CONTROL = 'public, max-age=0, s-maxage=60';

function sendJson(res, statusCode, body) {
  const payload = JSON.stringify(body);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', CACHE_CONTROL);
  res.end(payload);
}

function loadParts() {
  const raw = fs.readFileSync(path.join(process.cwd(), 'data/parts.json'), 'utf8');
  const data = JSON.parse(raw);
  if (!data || !Array.isArray(data.parts)) {
    throw new Error('data/parts.json 缺少 parts 数组');
  }
  return data.parts;
}

function getId(req) {
  const query = req && req.query && typeof req.query === 'object' ? req.query.id : undefined;
  if (query != null) {
    const value = Array.isArray(query) ? query[0] : query;
    if (value != null && String(value) !== '') return String(value);
  }

  const rawUrl = req && typeof req.url === 'string' ? req.url : '';
  try {
    const pathname = new URL(rawUrl, 'http://localhost').pathname;
    const segments = pathname.split('/').filter(Boolean);
    if (segments.length >= 3 && segments[0] === 'api' && segments[1] === 'parts') {
      return decodeURIComponent(segments[2]);
    }
  } catch (_) {
    // 忽略非法 URL，按未命中处理
  }
  return '';
}

function handler(req, res) {
  if (req && req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'method not allowed' });
    return;
  }

  const id = getId(req);
  if (!id) {
    sendJson(res, 404, { error: 'not found' });
    return;
  }

  let parts;
  try {
    parts = loadParts();
  } catch (err) {
    sendJson(res, 500, { error: 'data unavailable' });
    return;
  }

  const part = parts.find((item) => item && typeof item === 'object' && String(item.id) === id);
  if (!part) {
    sendJson(res, 404, { error: 'not found' });
    return;
  }

  sendJson(res, 200, { part });
}

module.exports = handler;
module.exports.default = handler;
