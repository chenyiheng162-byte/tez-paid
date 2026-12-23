# Did the tez arrive? Checking a Tezos payment without missing most of them

You run a small shop, a bot or a donation page. Someone says they paid you 5 tez. How does your code know?

The obvious answer is to read new blocks and look for a transaction to your address. That version misses most payments. We counted every tez transfer on mainnet in 600 consecutive blocks (16371063 to 16371662, about one hour on 23 December 2026):

| How the tez moved | Transfers |
|---|---|
| Sent directly, visible at the top level of an operation | 157 |
| Sent by a smart contract, inside another operation's receipt | 286 |

So 65% of the transfers in that hour were not where a simple reader looks. Marketplace sales are a typical case. One hour is a small sample and the share will vary, so run `node survey.mjs 600` for a fresh count. We compared ours with the TzKT indexer over the same blocks and the numbers were identical.

This tutorial builds a payment checker of about 90 lines. It needs Node.js 20 or newer and nothing else: no packages, no wallet, no secret key, no API account.

## Try it first

This replays a real art sale. The buyer sent 222 tez to a marketplace contract, and the contract paid the seller in two parts.

```
node watch.mjs tz1hGGhfCvHya1aehdFe8mDbXdogwz8BrwN9 216.45 --from 16371662 --to 16371666
```

```
16371664  +55.5 tez, sent by a contract, from KT1PHubm9…  ooyRxDh3…
16371664  +160.95 tez, sent by a contract, from KT1PHubm9…  ooyRxDh3…
PAID 216.45 of 216.45 tez, final at block 16371664
```

(Addresses and hashes are shortened here.) Leave out `--from` and `--to` to wait for a payment from now on. The command exits with 0 once the amount has arrived, so you can use it in a script.

## Step 1: get the right list

Every block sorts its operations into four lists. Payments are in the last one, number 3, the manager operations:

```
curl https://rpc.tzkt.io/mainnet/chains/main/blocks/16371664/operations/3
```

Each operation has `contents`, and each item that sends tez has `"kind": "transaction"`, a `destination`, and an `amount`.

## Step 2: read the receipt, not the request

`amount` is what the sender asked for. Whether it happened is in the receipt, at `metadata.operation_result.status`. Only `applied` moved money. `failed`, `backtracked` and `skipped` operations are also stored in blocks, amount included.

Block 16370577 holds both kinds, sent to the same contract:

```
node watch.mjs KT1PmRCdyJEXKGmH9ewFKRFv2z94kWiWN42t 84.795019 --from 16370577 --to 16370577
```

```
16370577  +85.103223 tez, direct, from tz1Ke2hJ4…  opZTyvYQ…
16370577  ignored 84.795019 tez: operation did not succeed  opJrSC4Q…
PAID 85.103223 of 84.795019 tez, final at block 16370577
```

The second operation was a batch. A later step failed, so the first step was undone, but its 84.795019 tez is still written in the block. A reader that skips the status check would credit it.

## Step 3: look inside for contract payments

When a contract sends tez, the transfer is in `metadata.internal_operation_results` of the operation that called the contract. These entries have the same `destination` and `amount`, but their status is at `result.status`.

Count one only if it is `applied` and the operation around it is `applied` too. See `transfers()` in [`lib.mjs`](lib.mjs).

A node may also leave out a receipt that is too large. The code stops with an error in that case. "I could not read it" must not turn into "nobody paid".

## Step 4: wait for two blocks

The newest block can still be replaced. Tezos's consensus makes a block final [once two more blocks are on top of it](https://octez.tezos.com/docs/active/consensus.html). At about six seconds per block, that is a wait of roughly 12 seconds.

So the checker never reads the head. It asks for the head's level, subtracts 2, and reads up to there:

```js
const final = head.level - FINAL_DEPTH;
for (; level <= final; level++) { /* read this block */ }
```

This also removes a common bug. Code that polls `head` every few seconds skips a block whenever two arrive between polls. Here every level is read in order, however slow the polling is.

Public RPC addresses often have several nodes behind them. The code checks that each block names the previous one as its `predecessor`, and reads operations by block hash, so answers from different nodes cannot be mixed up.

## Step 5: do the sums in whole numbers

The chain counts in mutez: 1 tez is 1,000,000 mutez, and amounts arrive as text. Convert them with `BigInt`. With ordinary JavaScript numbers, `0.1 + 0.2` is not `0.3`, and a customer who paid exactly the right price in two parts can look a fraction short.

## Before you use this for real money

- **Use a new address for each order.** A plain transfer carries no order number, so two customers paying the same price to one address look the same.
- **Save the last level you processed** and pass it as `--from` after a restart. Otherwise payments made while you were offline are missed.
- **For larger amounts, ask a second node** run by someone else. This checker believes the node it talks to.
- **Tokens are different.** USDt and other FA tokens do not appear as tez amounts. You need to read the token contract's transfers.
- **Public nodes limit you.** During our count, four requests at a time got `429 Too Many Requests`. The tool sends one at a time and retries with a pause.

## Files and tests

| File | What it does |
|---|---|
| `lib.mjs` | Reads transfers and final blocks |
| `watch.mjs` | Waits for a payment to an address |
| `survey.mjs` | Counts direct and contract transfers |

`npm test` runs eight offline tests. Two use real operations from the blocks above, trimmed to the fields the code reads.

Tested on 23 December 2026 with Node.js 26 against mainnet, reading past blocks. We did not send a payment ourselves.

Built with help from an AI coding assistant. MIT licence.
