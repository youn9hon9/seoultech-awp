const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('Google 로그인은 검증된 계정만 세션으로 연결하고 기존 이메일 계정을 보호한다', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'seoultech-awp-google-'));
  process.env.DB_PATH = path.join(tempDir, 'test.db');
  process.env.SESSION_SECRET = 'test-session-secret-at-least-32-characters';
  process.env.GOOGLE_OAUTH_CLIENT_ID = 'test-client.apps.googleusercontent.com';
  process.env.RENDER = 'true';

  const authLibraryPath = require.resolve('google-auth-library');
  const authLibrary = require(authLibraryPath);
  const originalExports = require.cache[authLibraryPath].exports;
  require.cache[authLibraryPath].exports = {
    ...authLibrary,
    OAuth2Client: class {
      async verifyIdToken({ idToken, audience }) {
        assert.equal(audience, process.env.GOOGLE_OAUTH_CLIENT_ID);
        if (idToken === 'invalid') throw new Error('invalid signature');
        const profiles = {
          google: { sub: 'google-sub-1', email: 'google@example.com', email_verified: true, name: 'Google 사용자' },
          collision: { sub: 'google-sub-2', email: 'local@example.com', email_verified: true, name: '다른 사람' },
          unverified: { sub: 'google-sub-3', email: 'unverified@example.com', email_verified: false },
        };
        return { getPayload: () => profiles[idToken] };
      }
    },
  };

  const app = require('../server');
  const db = require('../database');
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (url, body) => fetch(`${base}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Moa-Request': '1', 'X-Forwarded-Proto': 'https' },
    body: JSON.stringify(body),
  });

  try {
    let response = await post('/api/register', { name: '로컬 사용자', email: 'local@example.com', password: 'local-password-123' });
    assert.equal(response.status, 201);

    response = await post('/api/login/google', { credential: 'invalid' });
    assert.equal(response.status, 401);
    response = await post('/api/login/google', { credential: 'unverified' });
    assert.equal(response.status, 401);
    response = await post('/api/login/google', { credential: 'collision' });
    assert.equal(response.status, 409);
    assert.equal(db.prepare('SELECT google_sub FROM users WHERE email = ?').get('local@example.com').google_sub, null);

    response = await post('/api/login/google', { credential: 'google' });
    assert.equal(response.status, 200);
    const first = await response.json();
    const cookie = response.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    assert.match(response.headers.get('set-cookie'), /; Secure;/);
    response = await fetch(`${base}/api/me`, { headers: { Cookie: cookie } });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).user.id, first.user.id);

    response = await post('/api/login/google', { credential: 'google' });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).user.id, first.user.id);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM users WHERE google_sub = ?').get('google-sub-1').count, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    require.cache[authLibraryPath].exports = originalExports;
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
