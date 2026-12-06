import type { IncomingMessage, ServerResponse } from 'node:http';
import { fetchAppUpdateInfo } from '../server/appUpdateCore.ts';

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if ((req.method || 'GET').toUpperCase() !== 'GET') {
    sendJson(res, 405, { error: 'Método não permitido.' });
    return;
  }

  const parsedUrl = new URL(req.url || '/', 'http://localhost');
  const requestedRepo = parsedUrl.searchParams.get('repo');
  const result = await fetchAppUpdateInfo(requestedRepo);
  sendJson(res, result.status, result.body);
}
