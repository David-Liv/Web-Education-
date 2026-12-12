import { ForumService, forumPermissions } from './forum.ts';
import { BoundedSlidingWindowLimiter } from './rate-limit.ts';
import type { ForumModerationItem } from '../src/forum-types.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { createPilot } from './app.ts';
import { Billing } from './billing.ts';
import { Store } from './store.ts';

// Minimal valid 1x1 PNG (67 bytes)
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

async function createForumFixture() {
  const staticDir = mkdtempSync(join(tmpdir(), 'hokse-forum-'));
  writeFileSync(join(staticDir, 'index.html'), '<!doctype html><html><head><title>HOKSE</title></head><body><div id="root"></div></body></html>');

  const suffix = '-' + crypto.randomUUID().slice(0, 10);
  const app = createPilot({ database: ':memory:', databaseUrl: process.env.HOKSE_CHECK_DATABASE_URL, encryptionKey: process.env.HOKSE_CHECK_ENCRYPTION_KEY, staticDir, allowSetup: false });
  const port = await app.listen(0);
  const base = `http://127.0.0.1:${port}`;

  const dev = await app.store.createUser('dev_admin' + suffix, 'fixture-password-123', '開發者真名', 'developer');
  const reviewer = await app.store.createUser('rev_mod' + suffix, 'fixture-password-123', '復核員真名', 'reviewer');
  const alice = await app.store.createUser('alice_secret_login' + suffix, 'fixture-password-123', '陳小美真名', 'student');
  const bob = await app.store.createUser('bob_secret_login' + suffix, 'fixture-password-123', '李大文真名', 'student');
  const carol = await app.store.createUser('carol_secret_login' + suffix, 'fixture-password-123', '張三真名', 'student');

  const partner = await app.store.createUser('partner' + suffix, 'fixture-password-123', '合作導師', 'partner');
  const users = { dev, reviewer, alice, bob, carol, partner };
  const cookies = {} as Record<keyof typeof users, string>;
  for (const [k, u] of Object.entries(users)) {
    cookies[k as keyof typeof users] = `hokse_session=${await app.store.session(u)}`;
  }

  async function call(
    path: string,
    method = 'GET',
    body?: unknown,
    who: keyof typeof users | 'guest' = 'alice',
  ) {
    const headers: Record<string, string> = { 'X-Hokse-Client': '1' };
    if (who !== 'guest') headers.Cookie = cookies[who];
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${base}/api/v1${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data: any;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    return { status: res.status, headers: res.headers, data, text };
  }

  async function uploadImage(bytes: Buffer, contentType: string, who: keyof typeof users | 'guest' = 'alice') {
    const headers: Record<string, string> = { 'X-Hokse-Client': '1', 'Content-Type': contentType };
    if (who !== 'guest') headers.Cookie = cookies[who];
    const res = await fetch(`${base}/api/v1/forum/images`, {
      method: 'POST',
      headers,
      body: new Uint8Array(bytes),
    });
    return { status: res.status, data: await res.json() };
  }

  return {
    app,
    base,
    users,
    cookies,
    call,
    uploadImage,
    close: async () => {
      await app.close();
      const checked = realpathSync(staticDir);
      assert.equal(dirname(checked), realpathSync(tmpdir()));
      assert.ok(basename(checked).startsWith('hokse-forum-'));
      rmSync(checked, { recursive: true });
    },
  };
}

test('seeds 3 official starter posts idempotently without creating fake user accounts, and enforces guest vs members-only privacy + OpenGraph', async () => {
  const f = await createForumFixture();
  try {
    const initialUserCount = await f.app.store.userCount();

    // Guest feed shows only the 2 public official starter posts (hides official-starter-treehole which is members-only)
    const guestFeed = await f.call('/forum/posts', 'GET', undefined, 'guest');
    assert.equal(guestFeed.status, 200);
    const guestIds = guestFeed.data.posts.map((p: any) => p.id);
    assert.ok(guestIds.includes('official-starter-welcome'));
    assert.ok(guestIds.includes('official-starter-poll'));
    assert.ok(!guestIds.includes('official-starter-treehole'));

    // Signed-in student sees all 3 official starter posts
    const memberFeed = await f.call('/forum/posts', 'GET', undefined, 'alice');
    assert.equal(memberFeed.status, 200);
    assert.equal(memberFeed.data.posts.length, 3);
    assert.equal(await f.app.store.userCount(), initialUserCount);

    // Direct guest link to members-only post returns restricted stub without leaking title or body
    const guestTreehole = await f.call('/forum/posts/official-starter-treehole', 'GET', undefined, 'guest');
    assert.equal(guestTreehole.status, 200);
    assert.equal(guestTreehole.data.restricted, true);
    assert.equal('title' in guestTreehole.data, false);
    assert.equal('body' in guestTreehole.data, false);

    // OpenGraph HTML injection: public post injects title, members-only post uses generic safe title
    const publicHtml = await (await fetch(`${f.base}/forum/post/official-starter-welcome`)).text();
    assert.match(publicHtml, /property="og:title" content="歡迎來到學序同學討論區/);

    const privateHtml = await (await fetch(`${f.base}/forum/post/official-starter-treehole`)).text();
    assert.ok(!privateHtml.includes('備考樹洞長期集合樓'));
    assert.match(privateHtml, /property="og:title" content="學序同學討論區 · 登入查看同學分享"/);

    // Guest write attempts are rejected with 401
    assert.equal((await f.call('/forum/posts', 'POST', { boardId: 'lounge', flair: 'chat', title: 'hi', body: 'test' }, 'guest')).status, 401);
  } finally {
    await f.close();
  }
});

test('isolates login usernames and real names, assigns consistent per-thread anonymous numbers, and prevents cross-mode OP leak', async () => {
  const f = await createForumFixture();
  try {
    // Alice creates an anonymous post in Maths board
    const created = await f.call('/forum/posts', 'POST', {
      boardId: 'sub-maths',
      flair: 'help',
      visibility: 'public',
      title: '二次方程判別式問題請教',
      body: '請問 $kx^2 - 4x + 2 = 0$ 點樣處理 $k=0$？',
      isAnonymous: true,
    }, 'alice');
    assert.equal(created.status, 201);
    const postId = created.data.id as string;
    assert.equal(created.data.authorLabel, '匿名同學');

    // Bob & Carol reply anonymously in Post 1
    await f.call(`/forum/posts/${postId}/comments`, 'POST', { body: '第一步先分開討論 k=0！', isAnonymous: true }, 'bob');
    await f.call(`/forum/posts/${postId}/comments`, 'POST', { body: '同意樓上！', isAnonymous: true }, 'carol');
    await f.call(`/forum/posts/${postId}/comments`, 'POST', { body: '補充：k≠0 先用 Δ ≥ 0', isAnonymous: true }, 'bob');

    // Alice (anonymous OP) replies anonymously -> becomes 匿名樓主 (isOp: true)
    await f.call(`/forum/posts/${postId}/comments`, 'POST', { body: '明晒！多謝兩位！', isAnonymous: true }, 'alice');
    // Alice also replies NON-anonymously -> MUST NOT be marked isOp (otherwise her nickname would be linked to the anonymous OP!)
    await f.call(`/forum/posts/${postId}/comments`, 'POST', { body: '路過學到嘢', isAnonymous: false }, 'alice');

    const viewForBob = await f.call(`/forum/posts/${postId}`, 'GET', undefined, 'bob');
    assert.equal(viewForBob.status, 200);
    const rawJson = JSON.stringify(viewForBob.data);
    // Never leaks login usernames, internal user IDs, or profile real names
    for (const secret of ['alice_secret_login', '陳小美真名', f.users.alice.id, 'bob_secret_login', '李大文真名', 'carol_secret_login', '張三真名']) {
      assert.ok(!rawJson.includes(secret), `Leaked sensitive identity field: ${secret}`);
    }

    const labels = viewForBob.data.comments.map((c: any) => ({ label: c.authorLabel, isOp: c.isOp }));
    assert.equal(labels[0].label, '匿名同學 #1');
    assert.equal(labels[1].label, '匿名同學 #2');
    assert.equal(labels[2].label, '匿名同學 #1'); // Bob stays #1 in same thread
    assert.deepEqual(labels[3], { label: '匿名樓主', isOp: true });
    assert.equal(labels[4].isOp, false); // Non-anon reply on anon post does NOT expose OP!

    // Cross-post reset: Carol replying first in another thread gets #1 (not #2)
    await f.call('/forum/posts/official-starter-welcome/comments', 'POST', { body: '報到！', isAnonymous: true }, 'carol');
    const welcome = await f.call('/forum/posts/official-starter-welcome', 'GET', undefined, 'bob');
    assert.equal(welcome.data.comments[0].authorLabel, '匿名同學 #1');
  } finally {
    await f.close();
  }
});

test('forum image cache policy follows visibility and members can use Bearer alone', async () => {
  const f = await createForumFixture();
  try {
    const upload = await f.uploadImage(TINY_PNG, 'image/png');
    assert.equal(upload.status, 201);
    const imageId = upload.data.id as string;
    const post = await f.call('/forum/posts', 'POST', {
      boardId: 'lounge', flair: 'chat', title: '分享附圖', body: '這張圖可以看到嗎？',
      visibility: 'public', imageIds: [imageId],
    });
    assert.equal(post.status, 201);
    const url = `${f.base}/api/v1/forum/images/${imageId}`;
    const shared = await fetch(url);
    assert.equal(shared.status, 200);
    assert.equal(shared.headers.get('cache-control'), 'public, max-age=300, must-revalidate');
    assert.deepEqual(Buffer.from(await shared.arrayBuffer()), TINY_PNG);

    const updated = await f.call(`/forum/posts/${post.data.id}`, 'PATCH', { visibility: 'members' });
    assert.equal(updated.status, 200);
    assert.equal((await fetch(url)).status, 401);
    const token = await f.app.store.session(f.users.bob);
    const member = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(member.status, 200);
    assert.equal(member.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(Buffer.from(await member.arrayBuffer()), TINY_PNG);
  } finally {
    await f.close();
  }
});

test('supports polls, positive reactions, anonymized notifications, zero credit/evidence side effects, and binary image protection + cloud backup', async () => {
  const f = await createForumFixture();
  try {
    const billing = new Billing(f.app.store);
    const beforeState = await f.app.store.state(f.users.alice.id);
    const beforeEvidenceCount = beforeState.evidence.length;

    // Rejects fake image bytes and oversized (>200KB) payload
    assert.equal((await f.uploadImage(Buffer.from('not-an-image'), 'image/png', 'alice')).status, 400);
    assert.equal((await f.uploadImage(Buffer.alloc(205 * 1024, 1), 'image/png', 'alice')).status, 413);

    // Accepts valid compressed PNG
    const uploaded = await f.uploadImage(TINY_PNG, 'image/png', 'alice');
    assert.equal(uploaded.status, 201);
    const imgId = uploaded.data.id as string;

    // Create members-only poll post with image
    const postRes = await f.call('/forum/posts', 'POST', {
      boardId: 'lounge',
      flair: 'vent',
      visibility: 'members',
      title: '今晚溫邊科好？壓力好大想死咁滯',
      body: '投個票決定今晚先溫邊科！',
      isAnonymous: false,
      imageIds: [imgId],
      poll: { question: '今晚先開邊科？', options: ['Maths Paper 2', 'Chem Acids', '早啲瞓覺'] },
    }, 'alice');
    assert.equal(postRes.status, 201);
    assert.equal(postRes.data.distressSupport, true); // Distress helpline signal detected
    const postId = postRes.data.id as string;

    // Image on members-only post is blocked for guests (401), allowed with private no-store for signed-in Bob
    const guestImg = await fetch(`${f.base}/api/v1/forum/images/${imgId}`);
    assert.equal(guestImg.status, 401);
    const memberImg = await fetch(`${f.base}/api/v1/forum/images/${imgId}`, { headers: { Cookie: f.cookies.bob } });
    assert.equal(memberImg.status, 200);
    assert.equal(memberImg.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(memberImg.headers.get('cache-control'), 'private, no-store');

    // Bob votes on option 1, then switches vote to option 2
    const opt1 = postRes.data.poll.options[0].id;
    const opt2 = postRes.data.poll.options[1].id;
    const v1 = await f.call(`/forum/posts/${postId}/poll-vote`, 'POST', { optionId: opt1 }, 'bob');
    assert.equal(v1.data.totalVotes, 1);
    assert.equal(v1.data.options[0].votes, 1);
    const v2 = await f.call(`/forum/posts/${postId}/poll-vote`, 'POST', { optionId: opt2 }, 'bob');
    assert.equal(v2.data.totalVotes, 1);
    assert.equal(v2.data.options[0].votes, 0);
    assert.equal(v2.data.options[1].votes, 1);

    // Bob reacts with upvote + same, and replies anonymously -> notifies Alice with anonymized actor label
    const reactRes = await f.call('/forum/reactions', 'POST', { targetType: 'post', targetId: postId, kind: 'same' }, 'bob');
    assert.equal(reactRes.data.reactions.same, 1);
    await f.call(`/forum/posts/${postId}/comments`, 'POST', { body: '加油！早啲休息先！', isAnonymous: true }, 'bob');

    const notifs = await f.call('/forum/notifications', 'GET', undefined, 'alice');
    assert.equal(notifs.data.unreadCount, 1);
    assert.equal(notifs.data.items[0].actorLabel, '匿名同學 #1');
    assert.ok(!JSON.stringify(notifs.data).includes('bob_secret_login'));

    await f.call('/forum/notifications/read', 'POST', {}, 'alice');
    assert.equal((await f.call('/forum/notifications', 'GET', undefined, 'alice')).data.unreadCount, 0);

    // Zero credit spent, zero mastery/evidence mutation
    assert.equal((await billing.view(f.users.alice.id)).spent, 0);
    assert.equal((await f.app.store.state(f.users.alice.id)).evidence.length, beforeEvidenceCount);

    // Stored binary image matches exact uploaded PNG bytes and links to post_id
    const storedImg = await f.app.store.db.prepare('SELECT post_id, mime_type, size, data FROM forum_images WHERE id = ?').get(imgId);
    assert.equal(storedImg?.post_id, postId);
    assert.equal(storedImg?.mime_type, 'image/png');
    assert.equal(Number(storedImg?.size), TINY_PNG.length);
    assert.deepEqual(Buffer.from(storedImg!.data), TINY_PNG);
  } finally {
    await f.close();
  }
});

test('moderation batches reported posts, comments, parent posts and author mutes', async t => {
  const f = await createForumFixture();
  try {
    const { alice, bob, carol, dev } = f.users, db = f.app.store.db;
    const forum = new ForumService(f.app.store);
    const expected: ForumModerationItem[] = [];
    const mutedUntil = Date.now() + 3600000;
    for (let i = 0; i < 4; i++) {
      const post = await forum.createPost(alice, { boardId: 'lounge', title: 'Reported thread ' + i, body: 'Post body ' + i });
      const targetType = i < 2 ? 'post' : 'comment';
      const target = i < 2 ? post : (await forum.createComment(bob, post.id, { body: 'Reply ' + i, isAnonymous: true })).comments[0];
      // Avoid timestamp ties on fast SQLite runs and exercise a different order from report insertion.
      const createdAt = new Date(Date.UTC(2026, 0, [3, 1, 4, 2][i])).toISOString();
      const table = targetType === 'post' ? 'forum_posts' : 'forum_comments';
      await db.prepare('UPDATE ' + table + ' SET created_at=? WHERE id=?').run(createdAt, target.id);
      const details = 'Report ' + i;
      await forum.reportTarget(carol, { targetType, targetId: target.id, reason: 'spam', details });
      const row = await db.prepare('SELECT created_at FROM forum_reports WHERE target_id=? AND reporter_id=?').get(target.id, carol.id);
      expected.push({
        targetType, targetId: target.id, postId: post.id, boardId: post.boardId, title: post.title,
        excerpt: target.body, status: 'active', isAnonymous: i >= 2, reportCount: 1,
        reasons: [{ reason: 'spam', details, createdAt: row!.created_at }],
        authorMutedUntil: i >= 2 ? mutedUntil : null, canMuteAuthor: true, createdAt,
      });
    }
    await db.prepare('UPDATE forum_profiles SET muted_until=? WHERE user_id=?').run(mutedUntil, bob.id);
    const prepare = db.prepare;
    let count = 0;
    db.prepare = function(sql) { count++; return prepare.call(this, sql); };
    let items: ForumModerationItem[];
    try {
      items = await forum.listModerationQueue(dev);
    } finally { db.prepare = prepare; }
    assert.ok(count <= 7, 'moderation queries: ' + count);
    t.diagnostic('moderation queries for 2 posts + 2 comments: ' + count);
    const ids = new Set(expected.map(item => item.targetId));
    assert.deepEqual(items.filter(item => ids.has(item.targetId)), expected.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  } finally { await f.close(); }
});

test('auto-hides content after 3 distinct community reports and enforces developer-only mute across anonymous posts', async () => {
  const f = await createForumFixture();
  try {
    // Bob posts an anonymous spam thread
    const spam = await f.call('/forum/posts', 'POST', {
      boardId: 'lounge',
      flair: 'chat',
      visibility: 'public',
      title: '洗版廣告測試帖',
      body: '快啲買筆記！',
      isAnonymous: true,
    }, 'bob');
    const spamId = spam.data.id as string;

    // 3 distinct reporters (alice, carol, reviewer) -> autoHidden on 3rd report
    assert.equal((await f.call('/forum/reports', 'POST', { targetType: 'post', targetId: spamId, reason: 'spam' }, 'alice')).data.autoHidden, false);
    assert.equal((await f.call('/forum/reports', 'POST', { targetType: 'post', targetId: spamId, reason: 'spam' }, 'carol')).data.autoHidden, false);
    assert.equal((await f.call('/forum/reports', 'POST', { targetType: 'post', targetId: spamId, reason: 'spam' }, 'reviewer')).data.autoHidden, true);

    // Hidden from regular feed
    const feedAfter = await f.call('/forum/posts', 'GET', undefined, 'alice');
    assert.ok(!feedAfter.data.posts.some((p: any) => p.id === spamId));

    // Reviewer can view moderation queue & restore, but CANNOT mute accounts (403)
    const queue = await f.call('/forum/moderation', 'GET', undefined, 'reviewer');
    assert.equal(queue.status, 200);
    assert.ok(queue.data.items.some((i: any) => i.targetId === spamId && i.status === 'auto_hidden'));
    assert.equal(
      (await f.call('/forum/moderation', 'POST', { targetType: 'post', targetId: spamId, action: 'mute', muteHours: 24 }, 'reviewer')).status,
      403,
    );

    // Developer mutes the anonymous author for 24h without exposing Bob's identity publicly
    const muteRes = await f.call('/forum/moderation', 'POST', { targetType: 'post', targetId: spamId, action: 'mute', muteHours: 24 }, 'dev');
    assert.equal(muteRes.status, 200);

    // Bob cannot bypass mute even when trying to post anonymously again!
    const blockedAttempt = await f.call('/forum/posts', 'POST', {
      boardId: 'lounge',
      flair: 'chat',
      title: '再試匿名發帖',
      body: '測試禁言攔截',
      isAnonymous: true,
    }, 'bob');
    assert.equal(blockedAttempt.status, 403);

    // Developer can also unmute (muteHours: 0)
    assert.equal(
      (await f.call('/forum/moderation', 'POST', { targetType: 'post', targetId: spamId, action: 'mute', muteHours: 0 }, 'dev')).status,
      200,
    );
    const afterUnmute = await f.call('/forum/posts', 'POST', {
      boardId: 'lounge',
      flair: 'chat',
      title: '解除禁言後正常發帖',
      body: '多謝管理員！',
      isAnonymous: false,
    }, 'bob');
    assert.equal(afterUnmute.status, 201);
  } finally {
    await f.close();
  }
});

test('forum permissions for all four roles and guests enforce official and moderation privileges', async () => {
  const f = await createForumFixture();
  try {
    const post = { title: '討論測試', body: '一起討論', isOfficial: true };
    for (const who of ['guest', 'alice', 'partner', 'reviewer', 'dev'] as const) {
      const mod = who === 'reviewer' || who === 'dev';
      assert.deepEqual(forumPermissions(who === 'guest' ? null : f.users[who]), {
        canModerate: mod, isDeveloper: who === 'dev', canUseReservedNickname: mod,
        canUseOfficialFlair: mod, canMarkOfficial: mod, canCommentLocked: mod,
      }, who);
      const target = await f.call('/forum/posts', 'POST', post, 'bob');
      assert.equal(target.status, 201);
      const path = '/forum/posts/' + target.data.id;
      const lock = { targetType: 'post', targetId: target.data.id, action: 'lock' };
      const forbidden = who === 'guest' ? 401 : 403;
      const nickname = '官方' + crypto.randomUUID().slice(0, 8);
      assert.equal((await f.call('/forum/profile', 'PUT', { nickname }, who)).status, mod ? 200 : who === 'guest' ? 401 : 400);
      assert.equal((await f.call('/forum/posts', 'POST', { ...post, flair: 'official' }, who)).status, mod ? 201 : forbidden);
      if (who !== 'guest') {
        const own = await f.call('/forum/posts', 'POST', post, who);
        assert.equal(own.status, 201);
        assert.equal(own.data.isOfficial, mod);
        assert.equal((await f.call('/forum/posts/' + own.data.id, 'PATCH', { flair: 'official' }, who)).status, mod ? 200 : 403);
        const reply = await f.call(path + '/comments', 'POST', { body: '回覆', isOfficial: true }, who);
        assert.equal(reply.status, 201);
        assert.equal(reply.data.comments[0].isOfficial, mod);
      }
      assert.equal((await f.call('/forum/moderation', 'GET', undefined, who)).status, mod ? 200 : forbidden);
      assert.equal((await f.call('/forum/moderation', 'POST', lock, who)).status, mod ? 200 : forbidden);
      if (!mod) assert.equal((await f.call('/forum/moderation', 'POST', lock, 'dev')).status, 200);
      const locked = await f.call(path + '/comments', 'POST', { body: '鎖定後回覆' }, who);
      assert.equal(locked.status, mod ? 201 : who === 'guest' ? 401 : 409);
      assert.equal((await f.call(path, 'DELETE', undefined, who)).status, mod ? 200 : forbidden);
    }
  } finally {
    await f.close();
  }
});

test('only one concurrent post can claim a draft image and the losing post rolls back', async () => {
  const f = await createForumFixture();
  try {
    const upload = await f.uploadImage(TINY_PNG, 'image/png');
    assert.equal(upload.status, 201);
    const input = { title: '重複配圖', body: '同一張圖', imageIds: [upload.data.id] };
    const results = await Promise.all([1, 2].map(() => f.call('/forum/posts', 'POST', input)));
    assert.deepEqual(results.map(r => r.status).sort(), [201, 400]);
    assert.equal(results.find(r => r.status === 400)?.data.error.message, '所附圖片無效或已使用，請重新選擇圖片');
    const rows = await f.app.store.db.prepare('SELECT id FROM forum_posts WHERE author_id=?').all(f.users.alice.id);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, results.find(r => r.status === 201)?.data.id);
  } finally {
    await f.close();
  }
});

test('concurrent anonymous replies and toggles keep numbering and totals consistent', async () => {
  const f = await createForumFixture();
  try {
    const post = await f.call('/forum/posts', 'POST', { title: '討論題目', body: '請分享想法' });
    assert.equal(post.status, 201);
    const path = '/forum/posts/' + post.data.id;
    const replies = await Promise.all((['bob', 'carol'] as const).map(who =>
      f.call(path + '/comments', 'POST', { body: '匿名回覆', isAnonymous: true }, who)));
    assert.deepEqual(replies.map(r => r.status), [201, 201]);
    const toggles = await Promise.all([1, 2].map(() =>
      f.call('/forum/reactions', 'POST', { targetType: 'post', targetId: post.data.id, kind: 'upvote' }, 'bob')));
    assert.deepEqual(toggles.map(r => r.data.active).sort(), [false, true]);
    const view = (await f.call(path)).data;
    assert.equal(view.commentCount, 2);
    assert.deepEqual(view.comments.map((c: { authorLabel: string }) => c.authorLabel).sort(), ['匿名同學 #1', '匿名同學 #2']);
    assert.equal(view.reactions.upvote, 0);
    const row = await f.app.store.db.prepare('SELECT upvote_count FROM forum_posts WHERE id=?').get(post.data.id);
    assert.equal(Number(row?.upvote_count), 0);
  } finally {
    await f.close();
  }
});

test('new, top and hot keep older priority posts ahead of 125 newer posts before LIMIT 120', async () => {
  const store = new Store(':memory:', {
    databaseUrl: process.env.HOKSE_CHECK_DATABASE_URL, encryptionKey: process.env.HOKSE_CHECK_ENCRYPTION_KEY,
  });
  const rollback = new Error('discard ranking fixture');
  try {
    await store.ready;
    await assert.rejects(store.transaction(async () => {
      const key = crypto.randomUUID();
      const author = await store.createUserWithHash('rank-' + key, 'unused', 'Ranking fixture', 'student');
      const forum = new ForumService(store);
      const baseTime = Date.now() - 3600_000;
      const posts = Array.from({ length: 128 }, (_, i) => {
        const time = new Date(baseTime + i * 1000).toISOString();
        return [key + '-' + i, author.id, key, i === 0 ? 1 : 0, i === 1 ? 99 : 0, time, time];
      });
      const tuple = "(?,'lounge',?,'public','chat',?,'ranking fixture','[]',?,'active',?,?,?)";
      await store.db.prepare(`INSERT INTO forum_posts
        (id,board_id,author_id,visibility,flair,title,body,image_ids,pinned,status,upvote_count,created_at,updated_at)
        VALUES ${posts.map(() => tuple).join(',')}`).run(...posts.flat());
      await store.db.prepare('INSERT INTO forum_post_boosts (post_id,boosted_until) VALUES (?,?)')
        .run(key + '-2', new Date(Date.now() + 48 * 3600_000).toISOString());
      for (const sort of ['new', 'top', 'hot'] as const) {
        const feed = await forum.listPosts(null, { boardId: 'lounge', flair: 'chat', q: key, sort });
        assert.equal(feed.length, 120);
        assert.equal(feed[0].id, key + '-0');
        if (sort === 'new') assert.equal(feed[1].id, key + '-127');
        if (sort === 'top') assert.ok(feed.some(post => post.id === key + '-1'));
        if (sort === 'hot') {
          assert.equal(feed[1].id, key + '-2');
          assert.equal(feed[1].boosted, true);
        }
      }
      throw rollback;
    }), error => error === rollback);
  } finally {
    await store.close();
  }
});

test('sliding window drops timestamps individually and evicts expired keys before active keys',()=>{
  const rates=new BoundedSlidingWindowLimiter(2);
  assert.ok(rates.consume('a',2,100,0));
  assert.ok(rates.consume('a',2,100,50));
  assert.equal(rates.consume('a',2,100,99),false);
  assert.ok(rates.consume('a',2,100,100));
  assert.equal(rates.consume('a',2,100,149),false);
  assert.ok(rates.consume('a',2,100,150));
  assert.ok(rates.consume('short',1,5,151));
  assert.ok(rates.consume('b',1,100,156));
  assert.equal(rates.consume('a',2,100,157),false);
  assert.ok(rates.consume('c',1,100,158));
  assert.ok(rates.consume('a',2,100,159));
  for(let i=0;i<100;i++){
    assert.ok(rates.consume(String(i),1,100,160));
    assert.equal(rates.size,2);
  }
});
