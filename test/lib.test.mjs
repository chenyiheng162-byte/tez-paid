import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transfers, toMutez, fromMutez, finalBlocks, rpc, isAddress } from '../lib.mjs';

const block = (n) => JSON.parse(readFileSync(new URL(`fixtures/${n}.json`, import.meta.url)));
const sum = (ts, to) => ts.filter((t) => t.applied && t.to === to).reduce((a, t) => a + t.mutez, 0n);

test('amounts are exact and strictly parsed', () => {
  assert.equal(toMutez('0.1') + toMutez('0.2'), toMutez('0.3'));
  assert.equal(toMutez('9007199254.740993'), 9007199254740993n);
  for (const [tez, m] of [['1', 1000000n], ['0.000001', 1n], ['12.5', 12500000n]]) {
    assert.equal(toMutez(tez), m);
    assert.equal(fromMutez(m), tez);
  }
  for (const bad of ['', '-1', '1e3', '.5', '0.0000001', '1,5', 1]) assert.throws(() => toMutez(bad));
  assert.equal(fromMutez(100000000n), '100');
});

test('mainnet 16371664: a marketplace contract pays the seller through internal operations', () => {
  const seller = 'tz1hGGhfCvHya1aehdFe8mDbXdogwz8BrwN9';
  const ts = transfers(block(16371664));
  assert.equal(sum(ts, seller), toMutez('216.45'));
  assert.ok(ts.filter((t) => t.to === seller).every((t) => t.internal));
});

test('mainnet 16370577: a backtracked transfer shows an amount but moved nothing', () => {
  const t = transfers(block(16370577)).find((x) => x.mutez === 84795019n);
  assert.equal(t.applied, false);
});

test('mainnet 16370244: staking your own 12 tez is not a payment to yourself', () => {
  const [op] = block(16370244);
  assert.deepEqual([op.contents[0].amount, op.contents[0].metadata.operation_result.status], ['12000000', 'applied']);
  assert.deepEqual(transfers([op]), []);
});

test('an address with a typo is refused', () => {
  const good = ['tz1hGGhfCvHya1aehdFe8mDbXdogwz8BrwN9', 'tz3cC4osV2bznw37zNMyN9LruwBTTX43qHen', 'KT1PmRCdyJEXKGmH9ewFKRFv2z94kWiWN42t'];
  for (const a of good) {
    assert.ok(isAddress(a));
    for (let i = 3; i < a.length; i++) assert.ok(!isAddress(a.slice(0, i) + (a[i] === 'x' ? 'y' : 'x') + a.slice(i + 1)));
  }
  for (const bad of [undefined, '', good[0].slice(0, -1), `${good[0]}1`]) assert.ok(!isAddress(bad));
});

const tx = (status, internal) => [{ hash: 'o', contents: [{ kind: 'transaction', source: 'a', destination: 'b', amount: '5',
  metadata: { operation_result: { status }, internal_operation_results: internal } }] }];

test('an internal transfer never counts when its parent failed', () => {
  const inner = [{ kind: 'transaction', source: 'b', destination: 'c', amount: '7', result: { status: 'applied' } }];
  assert.equal(sum(transfers(tx('applied', inner)), 'c'), 7n);
  assert.equal(sum(transfers(tx('failed', inner)), 'c'), 0n);
});

test('a missing receipt is an error, not "no payment"', () => {
  assert.throws(() => transfers([{ hash: 'o', contents: [{ kind: 'transaction', amount: '5', metadata: 'too large' }] }]), /receipt missing/);
  assert.throws(() => transfers([{ hash: 'o', contents: [{ kind: 'transaction', amount: '5' }] }]), /receipt missing/);
});

function chain(heads, { forkAt } = {}) {
  let polls = 0;
  return async (path) => {
    if (path.endsWith('/head/header')) return { level: heads[Math.min(polls++, heads.length - 1)] };
    const id = path.split('/')[4].replace('h', '');
    if (path.endsWith('/header')) return { hash: `h${id}`, predecessor: Number(id) === forkAt ? 'other' : `h${id - 1}`, timestamp: 't' };
    return [];
  };
}
const read = async (...a) => { const l = []; for await (const b of finalBlocks(...a)) l.push(b.level); return l; };

test('a block is read only when two more blocks are on top, and none is skipped', async () => {
  const seen = [];
  const get = chain([11, 11, 12, 15]);
  let head;
  const spy = async (p) => { const r = await get(p); if (p.endsWith('/head/header')) head = r.level; return r; };
  for await (const b of finalBlocks(spy, { from: 10, to: 13, poll: 1 })) { assert.ok(head - b.level >= 2); seen.push(b.level); }
  assert.deepEqual(seen, [10, 11, 12, 13]);
});

test('stops when two answers belong to different chains', async () => {
  await assert.rejects(read(chain([20], { forkAt: 12 }), { from: 10, to: 13 }), /does not follow/);
});

test('retries a 429 and gives up in the end', async () => {
  let n = 0;
  const f = (ok) => async () => (++n >= ok ? { ok: true, json: async () => 1 } : { ok: false, status: 429 });
  assert.equal(await rpc('x', { fetch: f(3), pause: 1 })('/'), 1);
  n = 0;
  await assert.rejects(rpc('x', { fetch: f(99), pause: 1 })('/'), /429/);
  assert.equal(n, 4);
});
