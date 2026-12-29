import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import type { SSRManifest } from 'astro';

const distUrl = new URL('../../../dist/', import.meta.url);

// The bundler can drop code that works in source, so this tests the published build.
const { createExports }: typeof import('~/server') = await import(
  new URL('server.mjs', distUrl).href
);

const manifest = {
  adapterName: '@nurodev/astro-bun',
  assets: new Set(),
  base: '/',
  hrefRoot: import.meta.url,
  logLevel: 'error',
  routes: [],
  trailingSlash: 'ignore',
} as unknown as SSRManifest;

let clientDir: string;
let origin: string;
let server: ReturnType<typeof createExports>;

beforeAll(async () => {
  clientDir = await mkdtemp(path.join(os.tmpdir(), 'astro-bun-'));
  await Bun.write(path.join(clientDir, 'hello.txt'), 'hello');

  const probe = Bun.serve({ fetch: () => new Response(), port: 0 });
  const { port } = probe;
  await probe.stop(true);

  origin = `http://127.0.0.1:${port}`;
  server = createExports(manifest, {
    assets: '_astro',
    client: pathToFileURL(`${clientDir}/`).href,
    host: '127.0.0.1',
    port,
    server: distUrl.href,
  });
  server.start();
});

afterAll(async () => {
  server.stop();
  await rm(clientDir, { force: true, recursive: true });
});

test('serves static files', async () => {
  const response = await fetch(`${origin}/hello.txt`);

  expect(response.status).toBe(200);
  expect(await response.text()).toBe('hello');
});

test('responds with a 404 to a well-formed path that does not exist', async () => {
  const response = await fetch(`${origin}/caf%C3%A9`);

  expect(response.status).toBe(404);
});

test.each(['/%E0%A4%A', '/foo%ff', '/%'])(
  'responds with a 400 to the undecodable path %p',
  async (pathname) => {
    const response = await fetch(`${origin}${pathname}`);

    expect(response.status).toBe(400);
    expect(await response.text()).toBe('Bad Request');
  },
);

test.each(['/..%2fpackage.json', '/foo%00'])(
  'logs the error and hides it from the client when serving %p fails',
  async (pathname) => {
    const consoleError = spyOn(console, 'error').mockImplementation(() => {});
    const response = await fetch(`${origin}${pathname}`);
    const logged = consoleError.mock.calls.flat().join('\n');
    consoleError.mockRestore();

    expect(response.status).toBe(500);
    expect(await response.text()).toBe('Internal Server Error');
    expect(logged).toContain('TypeError');
  },
);
