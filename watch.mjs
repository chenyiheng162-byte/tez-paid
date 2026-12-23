#!/usr/bin/env node
// node watch.mjs <address> <tez> [--from LEVEL] [--to LEVEL] [--rpc URL]
// Exits 0 when final transfers to <address> add up to <tez>. Exits 1 on error or when --to is reached first.
import { parseArgs } from 'node:util';
import { rpc, finalBlocks, toMutez, fromMutez, isAddress } from './lib.mjs';

const { values: o, positionals: [address, tez] } = parseArgs({
  allowPositionals: true,
  options: { from: { type: 'string' }, to: { type: 'string' }, rpc: { type: 'string', default: 'https://rpc.tzkt.io/mainnet' } },
});
const level = (v) => {
  if (v === undefined) return undefined;
  if (!/^\d+$/.test(v)) throw new Error(`Not a block level: ${v}`);
  return Number(v);
};
try {
  if (!address || !tez) throw new Error('Usage: node watch.mjs <address> <tez> [--from LEVEL] [--to LEVEL] [--rpc URL]');
  if (!isAddress(address)) throw new Error(`Not a valid Tezos address, check for a typo: ${address}`);
  const due = toMutez(tez);
  if (due === 0n) throw new Error('The amount must be more than zero');
  let paid = 0n, started = false;
  for await (const b of finalBlocks(rpc(o.rpc), { from: level(o.from), to: level(o.to) })) {
    if (!started) { started = true; console.log(`Reading from block ${b.level}. To start over later: --from ${b.level}`); }
    for (const t of b.transfers) {
      if (t.to !== address) continue;
      const how = t.internal ? 'sent by a contract' : 'direct';
      if (!t.applied) { console.log(`${b.level}  ignored ${fromMutez(t.mutez)} tez: operation did not succeed  ${t.hash}`); continue; }
      paid += t.mutez;
      console.log(`${b.level}  +${fromMutez(t.mutez)} tez, ${how}, from ${t.from}  ${t.hash}`);
    }
    if (paid >= due) { console.log(`PAID ${fromMutez(paid)} of ${fromMutez(due)} tez, final at block ${b.level}`); process.exit(0); }
  }
  console.log(`NOT PAID ${fromMutez(paid)} of ${fromMutez(due)} tez`);
} catch (e) { console.error(e.message); }
process.exitCode = 1;
