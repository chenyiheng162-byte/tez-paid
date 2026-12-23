#!/usr/bin/env node
// node survey.mjs [blocks=300] [lastLevel]   Counts tez transfers by how they were sent. 600 blocks take several minutes.
import { rpc, transfers, FINAL_DEPTH } from './lib.mjs';
const n = Number(process.argv[2] ?? 300);
const get = rpc(process.env.RPC ?? 'https://rpc.tzkt.io/mainnet');
const last = Number(process.argv[3] ?? (await get('/chains/main/blocks/head/header')).level - FINAL_DEPTH);
const first = last - n + 1;
const c = { direct: 0, directToUser: 0, internal: 0, internalToUser: 0, notApplied: 0 };
// One request at a time with a pause: public nodes answer 429 to anything faster.
for (let level = first; level <= last; level++) {
  for (const t of transfers(await get(`/chains/main/blocks/${level}/operations/3`))) {
    if (!t.applied) c.notApplied++;
    else if (!t.internal) { c.direct++; if (t.to.startsWith('tz')) c.directToUser++; }
    else { c.internal++; if (t.to.startsWith('tz')) c.internalToUser++; }
  }
  await new Promise((r) => setTimeout(r, 400));
}
console.log(JSON.stringify({ first, last, blocks: n, ...c }));
