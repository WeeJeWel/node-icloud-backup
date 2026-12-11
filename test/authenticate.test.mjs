import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';

const require = createRequire(import.meta.url);
const { Response } = require('node-fetch');
const requests = [];
let responses;
let directory;

require.cache[require.resolve('node-fetch')].exports = async (url, options = {}) => {
  requests.push({ url, ...options });
  const expected = responses.shift();
  assert.ok(expected, `Unexpected request: ${url}`);
  assert.equal(new URL(url).pathname, expected.path);
  return new Response(JSON.stringify(expected.body || {}), {
    status: expected.status,
    headers: expected.headers,
  });
};

const { default: iCloudBackup } = await import('../lib/iCloudBackup.mjs');

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'icloud-backup-session-'));
  await mkdir(path.join(directory, '.credentials'));
  await writeFile(path.join(directory, '.credentials', `.session-${Buffer.from('test@example.com').toString('base64url')}`), JSON.stringify({
    version: 1,
    username: 'test@example.com',
    sessionToken: 'saved-session-token',
    trustToken: 'saved-trust-token',
  }));
  requests.length = 0;
  responses = [
    {
      path: '/setup/ws/1/accountLogin', status: 200,
      body: { dsInfo: { fullName: 'Test User' }, webservices: {} },
      headers: { 'set-cookie': 'X-APPLE-WEBAUTH-TOKEN=service-cookie; Path=/; Secure' },
    },
    { path: '/setup/ws/1/requestWebAccessState', status: 200 },
  ];
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

test('resumes without credentials and shares concurrent authentication', async () => {
  const backup = new iCloudBackup({ filepath: directory });
  backup.log = () => {};
  await Promise.all([backup.authenticate(), backup.authenticate()]);
  assert.equal(backup.api.status, 'Ready');
  assert.equal(backup.api.options.password, null);
  assert.equal(backup.api.options.useKeychain, false);
  assert.equal(requests.length, 2);
  assert.deepEqual(JSON.parse(requests[0].body), {
    dsWebAuthToken: 'saved-session-token', trustToken: 'saved-trust-token',
  });
});

test('unattended runs report an expired session without attempting password login', async () => {
  responses = [{ path: '/setup/ws/1/accountLogin', status: 421 }];
  const backup = new iCloudBackup({ filepath: directory });
  backup.log = () => {};
  await assert.rejects(backup.authenticate(), /Run interactively to sign in again/);
  assert.equal(requests.length, 1);
  assert.equal(backup.api.options.username, 'test@example.com');
});

test('unattended runs report a missing session without contacting Apple', async () => {
  await rm(path.join(directory, '.credentials'), { recursive: true });
  const backup = new iCloudBackup({ filepath: directory });
  backup.log = () => {};
  await assert.rejects(backup.authenticate(), /No saved session/);
  assert.equal(requests.length, 0);
});

test('server errors preserve the session and propagate without a credential prompt', async () => {
  responses = [{ path: '/setup/ws/1/accountLogin', status: 500 }];
  const backup = new iCloudBackup({ filepath: directory });
  backup.log = () => {};
  await assert.rejects(backup.authenticate(), /Invalid status code: 500/);
  assert.equal(requests.length, 1);
  const sessionFile = path.join(directory, '.credentials', `.session-${Buffer.from('test@example.com').toString('base64url')}`);
  assert.equal(JSON.parse(await readFile(sessionFile, 'utf8')).sessionToken, 'saved-session-token');
});
