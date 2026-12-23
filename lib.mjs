// Read incoming tez payments from a Tezos node. No dependencies, no wallet, no indexer.
import { createHash } from 'node:crypto';

export const FINAL_DEPTH = 2; // Tenderbake: a block is final once two blocks sit on top of it

/** "1.5" -> 1500000n. Strings only: 0.1 + 0.2 is not 0.3 in a JavaScript number. */
export function toMutez(tez) {
  if (typeof tez !== 'string' || !/^\d+(\.\d{1,6})?$/.test(tez)) throw new Error(`Not a tez amount: ${tez}`);
  const [whole, part = ''] = tez.split('.');
  return BigInt(whole) * 1_000_000n + BigInt(part.padEnd(6, '0'));
}

export function fromMutez(mutez) {
  const s = mutez.toString().padStart(7, '0');
  return `${s.slice(0, -6)}.${s.slice(-6)}`.replace(/\.?0+$/, '');
}

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const sha256 = (b) => createHash('sha256').update(b).digest();

/** Checks the checksum built into every address, so a typo is caught instead of waited on forever. */
export function isAddress(text) {
  if (typeof text !== 'string' || !/^(tz[1-5]|KT1)[1-9A-HJ-NP-Za-km-z]{33}$/.test(text)) return false;
  let n = 0n;
  for (const ch of text) n = n * 58n + BigInt(BASE58.indexOf(ch));
  const bytes = Buffer.from(n.toString(16).padStart(54, '0'), 'hex'); // 3 prefix + 20 hash + 4 checksum
  return bytes.length === 27 && sha256(sha256(bytes.subarray(0, 23))).subarray(0, 4).equals(bytes.subarray(23));
}

/**
 * Every transaction with a non-zero amount in one block's manager operations
 * (GET /chains/main/blocks/<block>/operations/3), including the ones contracts send.
 * `applied` is false for anything that did not succeed. Transfers from an address to itself are
 * left out: nobody was paid, and staking your own tez is written this way.
 */
export function transfers(operations) {
  const out = [];
  for (const op of operations) {
    if (!Array.isArray(op.contents)) throw new Error(`Operation ${op.hash}: no contents`);
    for (const [index, c] of op.contents.entries()) {
      const result = c.metadata?.operation_result;
      // Nodes may drop receipts that are too large. Unknown must not be read as "no payment".
      if (!result?.status) throw new Error(`Operation ${op.hash}: receipt missing, ask another node`);
      const parent = result.status === 'applied';
      if (c.kind === 'transaction') push(c, parent, false, index);
      for (const i of c.metadata.internal_operation_results ?? []) {
        if (i.kind === 'transaction') push(i, parent && i.result?.status === 'applied', true, index);
      }
    }
    function push(t, applied, internal, index) {
      const mutez = BigInt(t.amount);
      if (mutez > 0n && t.source !== t.destination) out.push({ hash: op.hash, index, from: t.source, to: t.destination, mutez, applied, internal });
    }
  }
  return out;
}

export function rpc(base, { fetch: f = fetch, timeout = 15000, retries = 4, pause = 3000 } = {}) {
  return async (path) => {
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await f(base + path, { signal: AbortSignal.timeout(timeout) });
        if (!res.ok) throw new Error(`${res.status} from ${base}${path}`);
        return await res.json();
      } catch (e) {
        if (attempt >= retries) throw e;
        await new Promise((r) => setTimeout(r, pause * attempt));
      }
    }
  };
}

/** Yields final blocks in order, starting at `from` (default: the newest final block). */
export async function* finalBlocks(get, { from, to = Infinity, poll = 3000 } = {}) {
  let level = from, previous;
  while (level === undefined || level <= to) {
    const head = await get('/chains/main/blocks/head/header');
    const final = head.level - FINAL_DEPTH;
    level ??= final;
    for (; level <= Math.min(final, to); level++) {
      const header = await get(`/chains/main/blocks/${level}/header`);
      if (previous && header.predecessor !== previous) throw new Error(`Block ${level} does not follow the last one read`);
      previous = header.hash;
      // Ask by hash, so header and operations cannot come from different blocks.
      const operations = await get(`/chains/main/blocks/${header.hash}/operations/3`);
      yield { level, hash: header.hash, timestamp: header.timestamp, transfers: transfers(operations) };
    }
    if (level <= to) await new Promise((r) => setTimeout(r, poll));
  }
}
