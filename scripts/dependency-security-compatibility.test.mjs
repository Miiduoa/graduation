import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { test } from 'node:test';
import { URL, pathToFileURL } from 'node:url';
import './preview-deploy-workflow.test.mjs';

// Resolve through Expo so these checks exercise the same dependencies as mobile builds.
const mobileRequire = createRequire(new URL('../apps/mobile/package.json', import.meta.url));
const { getAssetData, getAssetSize } = mobileRequire('@expo/metro/metro/Assets');
const signing = mobileRequire('@expo/code-signing-certificates');

test('React declarations match the versions resolved by each app', async () => {
  for (const app of ['web', 'mobile']) {
    const manifestUrl = new URL(`../apps/${app}/package.json`, import.meta.url);
    const manifest = JSON.parse(await readFile(manifestUrl, 'utf8'));
    const appRequire = createRequire(manifestUrl);
    for (const dependency of ['react', 'react-dom']) {
      const installed = appRequire(`${dependency}/package.json`).version;
      assert.equal(manifest.dependencies[dependency], installed, `${app}: ${dependency} declaration differs from installed version`);
    }
  }
});

test('Metro parses image buffers and scaled files after removing image-size', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'metro-security-assets-'));
  try {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="32"></svg>',
    );
    assert.deepEqual(getAssetSize('svg', svg, 'icon.svg'), { width: 48, height: 32 });
    const filename = path.join(directory, 'icon@2x.svg');
    await writeFile(filename, svg);
    const data = await getAssetData(filename, 'assets/icon@2x.svg', [], 'ios', '/assets');
    assert.equal(data.width, 24);
    assert.equal(data.height, 16);
    assert.deepEqual(data.scales, [2]);
    assert.deepEqual(data.files, [filename]);
    assert.throws(() => getAssetSize('png', Buffer.alloc(0), 'empty.png'), /empty file/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('Expo signing resolves the patched node-forge override', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const signingRequire = createRequire(mobileRequire.resolve('@expo/code-signing-certificates'));
  const { version } = signingRequire('node-forge/package.json');
  assert.equal(version, manifest.pnpm.overrides['node-forge']);
  assert.match(version, /^\d+\.\d+\.\d+$/);
  const [major, minor] = version.split('.').map(Number);
  assert.ok(major > 1 || (major === 1 && minor >= 5), 'node-forge must include the 1.5.0 security fixes');
});

test('Expo signing supports certificate and PEM round trips with upgraded node-forge', () => {
  // Ephemeral test material stays in memory and never uses an existing credential.
  const keys = signing.generateKeyPair();
  const roundTripKeys = signing.convertKeyPairPEMToKeyPair(signing.convertKeyPairToPEM(keys));
  const certificate = signing.generateSelfSignedCodeSigningCertificate({
    keyPair: roundTripKeys,
    validityNotBefore: new Date(Date.now() - 60_000),
    validityNotAfter: new Date(Date.now() + 3_600_000),
    commonName: 'dependency-compatibility-test',
  });
  const parsed = signing.convertCertificatePEMToCertificate(
    signing.convertCertificateToCertificatePEM(certificate),
  );
  signing.validateSelfSignedCertificate(parsed, roundTripKeys);
  const signature = signing.signBufferRSASHA256AndVerify(
    roundTripKeys.privateKey,
    parsed,
    Buffer.from('local compatibility check'),
  );
  assert.ok(Buffer.from(signature, 'base64').length > 0);
  const csr = signing.convertCSRPEMToCSR(
    signing.convertCSRToCSRPEM(signing.generateCSR(roundTripKeys, 'dependency-compatibility-test')),
  );
  assert.equal(csr.verify(), true);
});

test('MCP supports the patched Hono adapter over local JSON and SSE HTTP', { timeout: 10_000 }, async (t) => {
  const rootRequire = createRequire(import.meta.url);
  const firebaseRequire = createRequire(rootRequire.resolve('firebase-tools'));
  const transportPath = firebaseRequire.resolve('@modelcontextprotocol/sdk/server/streamableHttp.js');
  const sdkRequire = createRequire(transportPath);
  const adapterPath = sdkRequire.resolve('@hono/node-server');
  const esmAdapter = await import(pathToFileURL(path.join(path.dirname(adapterPath), 'index.mjs')));
  assert.equal(typeof esmAdapter.getRequestListener, 'function');
  const { StreamableHTTPServerTransport } = sdkRequire(transportPath);

  for (const enableJsonResponse of [true, false]) {
    await t.test(enableJsonResponse ? 'JSON responses' : 'SSE responses', async () => {
      const nativeResponse = globalThis.Response;
      const received = [];
      const errors = [];
      const sends = [];
      let closed = false;
      const transport = new StreamableHTTPServerTransport({
        enableJsonResponse,
        sessionIdGenerator: () => 'local-compatibility-session',
      });
      transport.onclose = () => { closed = true; };
      transport.onerror = (error) => errors.push(error);
      transport.onmessage = (message, info) => {
        received.push({ message, authInfo: info.authInfo });
        if ('id' in message) {
          sends.push(transport.send({ jsonrpc: '2.0', id: message.id, result: { accepted: true } }));
        }
      };
      const server = createServer((req, res) => {
        req.auth = { token: 'synthetic-compatibility-token' };
        transport.handleRequest(req, res).catch((error) => {
          errors.push(error);
          res.writeHead(500).end();
        });
      });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      try {
        const url = `http://127.0.0.1:${server.address().port}/mcp`;
        const headers = {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        };
        const response = await globalThis.fetch(url, {
          method: 'POST',
          headers,
          signal: globalThis.AbortSignal.timeout(3_000),
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: {
              protocolVersion: '2025-03-26',
              capabilities: {},
              clientInfo: { name: 'test', version: '1' },
            },
          }),
        });
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('mcp-session-id'), 'local-compatibility-session');
        assert.match(
          response.headers.get('content-type'),
          enableJsonResponse ? /application\/json/ : /text\/event-stream/,
        );
        const body = await response.text();
        const payload = enableJsonResponse
          ? body
          : body.split('\n').find((line) => line.startsWith('data: ')).slice(6);
        const message = JSON.parse(payload);
        assert.deepEqual(message, { jsonrpc: '2.0', id: 1, result: { accepted: true } });
        const notification = await globalThis.fetch(url, {
          method: 'POST',
          signal: globalThis.AbortSignal.timeout(3_000),
          headers: {
            ...headers,
            'mcp-session-id': 'local-compatibility-session',
            'mcp-protocol-version': '2025-03-26',
          },
          body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
        });
        assert.equal(notification.status, 202);
        await notification.text();
        await Promise.all(sends);
        assert.equal(received.length, 2);
        assert.equal(received[0].authInfo.token, 'synthetic-compatibility-token');
        assert.deepEqual(errors, []);
        assert.equal(globalThis.Response, nativeResponse);
      } finally {
        await transport.close();
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
      }
      assert.equal(closed, true);
    });
  }
});

test('tar 8 file and stream extraction match the patched node-gyp, Expo CLI, and firebase-tools call sites', async () => {
  const rootRequire = createRequire(import.meta.url);
  const tar = rootRequire('tar');
  assert.equal(rootRequire('tar/package.json').version, '8.0.5');
  assert.equal(typeof tar.extract, 'function');
  assert.equal(typeof tar.create, 'function');
  await assert.rejects(
    () => tar.extract({ cwd: os.tmpdir() }),
    /extract needs input or file/,
    'tar 8 no longer returns a Node stream from extract() without input or file',
  );

  const expoRequire = createRequire(new URL('../apps/mobile/package.json', import.meta.url));
  const { extractAsync } = expoRequire('@expo/cli/build/src/utils/tar.js');
  const { extractNpmTarballAsync } = expoRequire('@expo/cli/build/src/utils/npm.js');
  const firebaseRequire = createRequire(rootRequire.resolve('firebase-tools/package.json'));
  firebaseRequire('tar');
  const nodeGypRequire = createRequire(rootRequire.resolve('node-gyp/package.json'));
  const nodeGypTar = nodeGypRequire('tar');
  assert.equal(nodeGypTar, tar);

  const directory = await mkdtemp(path.join(os.tmpdir(), 'tar8-compat-'));
  try {
    const source = path.join(directory, 'src');
    const archive = path.join(directory, 'demo.tgz');
    await mkdir(source);
    await writeFile(path.join(source, 'hello.txt'), 'campus-tar8\n');
    await tar.create(
      { gzip: true, file: archive, cwd: source, portable: true },
      ['hello.txt'],
    );

    const fileOut = path.join(directory, 'file-out');
    await mkdir(fileOut);
    await tar.extract({ file: archive, cwd: fileOut });
    assert.equal(await readFile(path.join(fileOut, 'hello.txt'), 'utf8'), 'campus-tar8\n');

    const expoFileOut = path.join(directory, 'expo-file-out');
    await mkdir(expoFileOut);
    await extractAsync(archive, expoFileOut);
    assert.equal(await readFile(path.join(expoFileOut, 'hello.txt'), 'utf8'), 'campus-tar8\n');

    const hashed = [];
    const streamOut = path.join(directory, 'stream-out');
    await mkdir(streamOut);
    await tar.extract({
      cwd: streamOut,
      strip: 0,
      filter: (entryPath) => entryPath === 'hello.txt',
      onwarn: (code, message) => hashed.push(`${code}:${message}`),
      input: createReadStream(archive),
    });
    assert.equal(await readFile(path.join(streamOut, 'hello.txt'), 'utf8'), 'campus-tar8\n');
    assert.deepEqual(hashed, []);

    const expoStreamOut = path.join(directory, 'expo-stream-out');
    await extractNpmTarballAsync(createReadStream(archive), {
      cwd: expoStreamOut,
      strip: 0,
      name: '',
    });
    assert.equal(await readFile(path.join(expoStreamOut, 'hello.txt'), 'utf8'), 'campus-tar8\n');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

const SETTLE_MS = 1_000;

async function settleWithin(promise, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} did not settle within ${SETTLE_MS}ms`));
        }, SETTLE_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function readableThatDestroys(chunks, error) {
  let index = 0;
  return new Readable({
    read() {
      if (index < chunks.length) {
        this.push(chunks[index++]);
        return;
      }
      this.destroy(error);
    },
  });
}

class ContentChecksum extends Transform {
  constructor() {
    super();
    this.digest = createHash('sha256');
    this.hex = '';
  }

  _transform(chunk, _encoding, callback) {
    this.digest.update(chunk);
    callback(null, chunk);
  }

  _flush(callback) {
    this.hex = this.digest.digest('hex');
    callback();
  }
}

async function extractLikePatchedNodeGyp(source, options) {
  const hasher = new ContentChecksum();
  const hashed = new PassThrough();
  const feed = pipeline(source, hasher, hashed);
  const extract = options.tar.extract({
    strip: options.strip,
    cwd: options.cwd,
    filter: options.filter,
    onwarn: options.onwarn,
    input: hashed,
  });
  try {
    await Promise.all([feed, extract]);
  } catch (error) {
    source.destroy(error);
    hashed.destroy(error);
    await Promise.allSettled([feed, extract]);
    throw error;
  }
  return hasher.hex;
}

test('tar 8 download errors reject instead of hanging at patched extract sites', { timeout: 8_000 }, async () => {
  const rootRequire = createRequire(import.meta.url);
  const tar = rootRequire('tar');
  const expoRequire = createRequire(new URL('../apps/mobile/package.json', import.meta.url));
  const { extractNpmTarballAsync } = expoRequire('@expo/cli/build/src/utils/npm.js');
  const nodeGypRequire = createRequire(rootRequire.resolve('node-gyp/package.json'));
  const expoNpmSource = await readFile(expoRequire.resolve('@expo/cli/build/src/utils/npm.js'), 'utf8');
  const nodeGypInstallSource = await readFile(
    path.join(path.dirname(nodeGypRequire.resolve('node-gyp/package.json')), 'lib/install.js'),
    'utf8',
  );
  assert.match(expoNpmSource, /pipeline\(stream, transformStream, hashed\)/);
  assert.match(expoNpmSource, /Promise\.allSettled/);
  assert.equal(expoNpmSource.includes('stream.pipe('), false);
  assert.match(nodeGypInstallSource, /pipeline\(res\.body, hasher, hashed\)/);
  assert.match(nodeGypInstallSource, /Promise\.allSettled/);
  assert.equal(nodeGypInstallSource.includes('.pipe('), false);

  const directory = await mkdtemp(path.join(os.tmpdir(), 'tar8-interrupt-'));
  try {
    const sourceDir = path.join(directory, 'src');
    const archive = path.join(directory, 'demo.tgz');
    await mkdir(sourceDir);
    await writeFile(path.join(sourceDir, 'hello.txt'), 'campus-tar8\n'.repeat(2_000));
    await tar.create(
      { gzip: true, file: archive, cwd: sourceDir, portable: true },
      ['hello.txt'],
    );
    const bytes = await readFile(archive);
    const prefix = bytes.subarray(0, 64);
    const sourceError = new Error('synthetic source error');

    const expoErrorOut = path.join(directory, 'expo-error');
    await mkdir(expoErrorOut);
    const expoErrorSource = readableThatDestroys([prefix], sourceError);
    await assert.rejects(
      () => settleWithin(
        extractNpmTarballAsync(expoErrorSource, { cwd: expoErrorOut, strip: 0, name: '' }),
        'Expo extractNpmTarballAsync source error',
      ),
      /synthetic source error/,
    );
    assert.equal(expoErrorSource.destroyed, true);

    const expoTruncOut = path.join(directory, 'expo-trunc');
    await mkdir(expoTruncOut);
    const expoTruncSource = Readable.from([prefix]);
    await assert.rejects(
      () => settleWithin(
        extractNpmTarballAsync(expoTruncSource, { cwd: expoTruncOut, strip: 0, name: '' }),
        'Expo extractNpmTarballAsync truncated archive',
      ),
      /unexpected end of file/,
    );
    assert.equal(expoTruncSource.destroyed, true);

    const nodeGypErrorOut = path.join(directory, 'node-gyp-error');
    await mkdir(nodeGypErrorOut);
    const nodeGypErrorSource = readableThatDestroys([prefix], sourceError);
    await assert.rejects(
      () => settleWithin(
        extractLikePatchedNodeGyp(nodeGypErrorSource, {
          tar,
          cwd: nodeGypErrorOut,
          strip: 0,
        }),
        'node-gyp extract source error',
      ),
      /synthetic source error/,
    );
    assert.equal(nodeGypErrorSource.destroyed, true);

    const nodeGypTruncOut = path.join(directory, 'node-gyp-trunc');
    await mkdir(nodeGypTruncOut);
    const nodeGypTruncSource = Readable.from([prefix]);
    await assert.rejects(
      () => settleWithin(
        extractLikePatchedNodeGyp(nodeGypTruncSource, {
          tar,
          cwd: nodeGypTruncOut,
          strip: 0,
        }),
        'node-gyp extract truncated archive',
      ),
      /unexpected end of file/,
    );
    assert.equal(nodeGypTruncSource.destroyed, true);

    const destFile = path.join(directory, 'not-a-dir');
    await writeFile(destFile, 'nope');
    const destFailSource = Readable.from([bytes]);
    await assert.rejects(
      () => settleWithin(
        extractLikePatchedNodeGyp(destFailSource, {
          tar,
          cwd: destFile,
          strip: 0,
        }),
        'node-gyp extract destination failure',
      ),
      /ENOTDIR|Cannot cd into/,
    );
    assert.equal(destFailSource.destroyed, true);

    const iterableOut = path.join(directory, 'iterable-error');
    await mkdir(iterableOut);
    async function* throwingIterable() {
      yield prefix;
      throw new Error('synthetic iterable error');
    }
    await assert.rejects(
      () => settleWithin(
        tar.extract({ cwd: iterableOut, input: throwingIterable() }),
        'tar 8.0.5 iterable error',
      ),
      /synthetic iterable error/,
    );

    const destroyOut = path.join(directory, 'input-destroy');
    await mkdir(destroyOut);
    const destroyedInput = new PassThrough();
    const destroyedExtract = tar.extract({ cwd: destroyOut, input: destroyedInput });
    queueMicrotask(() => destroyedInput.destroy(new Error('synthetic input destroy')));
    await assert.rejects(
      () => settleWithin(destroyedExtract, 'tar 8.0.5 input destroy'),
      /synthetic input destroy/,
    );

    const expoOkOut = path.join(directory, 'expo-ok');
    await mkdir(expoOkOut);
    const expoHash = await settleWithin(
      extractNpmTarballAsync(Readable.from([bytes]), { cwd: expoOkOut, strip: 0, name: '' }),
      'Expo extractNpmTarballAsync success',
    );
    assert.equal(expoHash, createHash('md5').update(bytes).digest('hex'));
    assert.equal(await readFile(path.join(expoOkOut, 'hello.txt'), 'utf8'), 'campus-tar8\n'.repeat(2_000));

    const nodeGypOkOut = path.join(directory, 'node-gyp-ok');
    await mkdir(nodeGypOkOut);
    const nodeGypHash = await settleWithin(
      extractLikePatchedNodeGyp(Readable.from([bytes]), {
        tar,
        cwd: nodeGypOkOut,
        strip: 0,
      }),
      'node-gyp extract success',
    );
    assert.equal(nodeGypHash, createHash('sha256').update(bytes).digest('hex'));
    assert.equal(await readFile(path.join(nodeGypOkOut, 'hello.txt'), 'utf8'), 'campus-tar8\n'.repeat(2_000));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
