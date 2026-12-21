import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import { once } from 'node:events';
import http, { type IncomingMessage } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { articleUrl, importArticle, publicDestination } from '../../import-reading.ts';
import { ImportError } from '../../import-validation.ts';
import { fetchArticle } from '../download.ts';

const source = new URL('http://article.fixture.test/index?PRIVATE_URL_MARKER');
const html = '<h1>周末</h1><article><p>第一段。</p><h2>第二天</h2><p>下一段。</p><script>alert(1)</script></article>';
const forbidden = ['127.0.0.1','0177.1','10.1.2.3','169.254.169.254','100.100.100.200','172.16.1.1',
  '192.168.1.1','[::1]','[::ffff:127.0.0.1]','[fd00:ec2::254]','[fe80::1]','[64:ff9b::a9fe:a9fe]',
  'postgres.railway.internal','worker.railway.internal.','metadata.google.internal'];

test('rejects private literals, mixed DNS answers, credentials and platform addresses before a connection', async t => {
  t.mock.method(http, 'get', () => assert.fail('Unexpected connection'));
  for (const host of forbidden) {
    assert.throws(() => articleUrl('http://' + host), ImportError);
    if (/^[0-9\[]/.test(host)) {
      const ip = host.replace(/[\[\]]/g, '');
      assert.throws(() => publicDestination([{ family: 4, address: '1.1.1.1' },
        { family: ip.includes(':') ? 6 : 4, address: ip }]), ImportError);
    }
  }
  for (const address of ['http://user:pass@example.test', 'http://168.63.129.16', 'http://postgres.railway.internal..']) {
    await assert.rejects(fetchArticle(new URL(address)), /public HTTP/);
  }
});

test('a real local site through a substituted connection, with the production resolver, redirects and limits', async t => {
  const paths: string[] = [];
  let redirect = '', changed = false;
  const server = http.createServer((req,res) => {
    paths.push(req.url!);
    assert.deepEqual(Object.keys(req.headers).sort(), ['accept','accept-encoding','connection','host','user-agent']);
    assert.equal(req.headers.host, source.host);
    res.setHeader('Content-Type', 'text/html');
    switch (req.url) {
      case '/start': res.writeHead(302, { Location: redirect }); break;
      case '/loop': res.writeHead(301, { Location: '/loop' }); break;
      case '/large': res.writeHead(200); res.write(Buffer.alloc(2**21)); res.write('x'); break;
      case '/compressed': res.setHeader('Content-Encoding','gzip'); res.write(gzipSync(Buffer.alloc(2**21+1))); break;
      case '/notice': res.write('<title>Sign in</title><p>Please log in to continue</p>'); break;
      case '/empty': res.write('<script>nothing()</script>'); break;
      case '/slow': res.write('<p>'); return;
      default: res.write(html);
    }
    res.end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  let resolutions = 0;
  const lookup = t.mock.method(dns, 'lookup', async (name: string, options: { all: boolean }) => {
    assert.equal(name, source.hostname);
    assert.equal(options.all, true);
    resolutions++;
    const answers = [{ family: 4, address: changed ? '127.0.0.1' : '1.1.1.1' }];
    changed = true;
    return answers;
  });
  syncBuiltinESMExports();
  t.after(() => { lookup.mock.restore(); syncBuiltinESMExports(); });
  // Run Node's HTTP client and the real lookup callback. Only the final
  // transport to the checked IP is replaced, never the address policy.
  const get = http.get;
  t.mock.method(http, 'get', (url: URL, options: http.RequestOptions, respond: (r: IncomingMessage) => void) =>
    get(url, {
      ...options, hostname: source.hostname, port: address.port, headers: { ...options.headers, Host: url.host },
      family: 4,
      lookup(hostname, settings, callback) {
        options.lookup!(hostname, settings, (error, ip, family) => {
          if (error) return callback(error, '', 0);
          assert.equal(ip, '1.1.1.1');
          assert.equal(family, 4);
          callback(null, '127.0.0.1', 4);
        });
      },
    }, respond));
  const page = (path: string) => {
    changed = false;
    return fetchArticle(new URL(path, source));
  };
  const hosted = await page(source.href);
  assert.equal(resolutions, 1);
  assert.equal(hosted.review, false);
  changed = false;
  const local = await importArticle(source);
  assert.deepEqual(hosted.article.paragraphs, local.paragraphs);
  assert.equal(hosted.article.title, local.title);
  assert.deepEqual(hosted.article.paragraphs.map(p => p.text), ['第一段。','第二天','下一段。']);
  for (const host of [...forbidden, '168.63.129.16', source.host]) {
    redirect = 'http://' + host + '/private';
    await assert.rejects(page('/start'), /public HTTP/);
    assert.equal(paths.at(-1), '/start');
  }
  lookup.mock.mockImplementation(async () => [{ address: '1.1.1.1', family: 4 }]);
  await assert.rejects(page('/loop'), /redirected too many/);
  assert.equal(paths.filter(p => p === '/loop').length, 5);
  for (const path of ['/large','/compressed']) await assert.rejects(page(path), { status: 413 });
  await assert.rejects(page('/empty'), /No readable/);
  await assert.rejects(page('/notice'), /sign-in/);
  const started = Date.now();
  await assert.rejects(page('/slow'), { status: 504 });
  assert.ok(Date.now() - started < 16_000);
});
