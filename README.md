# Neverfirst

Money that only moves together. Lock an amount with a secret condition ("take it only if we reach $5,000"). When a round closes, the contract finds the largest group whose conditions all hold, moves that group's money in one transaction, and refunds everyone else in private.

**Try it: https://neverfirst.vercel.app** (the Practice page needs no wallet)

An entry for the Zama track of the BNB Chain Privacy Hackathon. It runs on BNB Smart Chain testnet with test money, and nobody outside the project has reviewed the contract.

## What a round can do

- **Pay a wallet**: a shared bill, a group order, a repair, a creator's next project.
- **Open a PancakeSwap pool**: the group's money and the organiser's new token become a pool in one transaction, at one price. Each member holds private pool shares and can cash out later.

## Why it has to be private

With public numbers, the same round stops working:

- People wait to see what others put in, so a slow start ends it.
- Anyone can work out how much is missing, then pledge just enough to tip the round or hold back and let others pay.
- A round that fails shows everyone how little support it had, and from whom.

Here nobody can see those numbers, including the organiser, so the best thing to do is say what you would really give.

## How it works

1. The organiser sets up to 8 goals, a closing time and the smallest number of backers (3 or more).
2. A backer's browser encrypts the amount and the condition. The contract takes the encrypted amount from the backer's confidential USDC balance and keeps it. Every pledge runs the same operations, whatever is inside.
3. For each goal, the contract keeps an encrypted total of the money that accepts it.
4. After closing, `settle` picks the largest goal that is reached by the people who accept it. Only which goal was reached gets decrypted. If none was, nothing shows how close it came.
5. `publish` records that goal with a proof from the Zama Protocol. The money goes to the recipient, or `openPool` unwraps it and creates the pool.
6. `deliver` sends every backer the same kind of encrypted transfer: a refund for some, zero for others. Members also get their pool shares and the organiser's private link. It works for any backers in any order, so nobody has to wait for the others.

Anyone can call every step after closing. If the pool can't be opened, the round becomes a full refund. If no result is published within 7 days, anyone can trigger a full refund. No account has special rights over the contract, and it can't be upgraded.

## What it uses

| Part | Job |
|---|---|
| Zama Protocol | Adds, compares and selects encrypted numbers inside the contract |
| Zama's confidential USDC (ERC-7984) | Holds and moves the money without showing amounts |
| PancakeSwap V2 | The pool that the group's money opens |
| `PoolShares` (ERC-7984) | Private pool shares, one token per round |
| `RoundFactory` | Creates the pool shares, and tokens with a fixed supply for new projects |

## What is private

| Fact | Who can see it |
|---|---|
| That a wallet pledged | Everyone |
| Its amount and its condition | Only that wallet |
| How close an open or failed round is | Nobody |
| Which goal was reached | Everyone |
| The exact total, when a wallet is paid | The recipient |
| The exact total, when a pool round reaches a goal | Everyone |
| Whether a wallet was in or refunded | Only that wallet |

Limits:

- Turning USDC into confidential USDC shows the amount. Turn more than you pledge, or do it earlier.
- If one person owns every other wallet in the group that opened, they can subtract their own money from the total and see yours.
- An organiser can back their own round from other wallets. If the round pays them, that money comes straight back, so it costs them almost nothing. A goal that was reached doesn't prove that other people gave that much.
- A pledge can be empty, and nobody can tell. The number of pledges says little about how popular a round is. Empty pledges never count towards a goal or the smallest number of backers.
- Cashing out of a pool shows the amount cashed out.
- Cashing out of a pool, or turning private dollars back, takes two transactions. In the three withdrawals of private dollars we checked on testnet, an outside account sent the second one 10 to 13 seconds later. Nobody promises that, so the site waits 30 seconds for it and then asks the wallet. If the second transaction still doesn't happen, the site offers to finish it, but only in the browser that started it. The contracts keep the money for its owner until then.
- Zama's confidential USDC can be paused or replaced by Zama. It can also block a wallet, or let someone read every amount.
- Privacy depends on the Zama Protocol's key holders and coprocessors. If they never decrypt an amount that is on its way out, that amount stays where it is.

## Security

We attacked the contracts with hostile tokens, blocked wallets, copied pledges, false proofs and random rounds. Everything found was fixed, and each fix has a test in `contracts/test/`.

| Problem found | What happens now |
|---|---|
| A hostile project token could take the new pool's first shares, or skim its dollars while it opened | The token moves first, while the pool holds none of the group's dollars. If the pool already has shares after that, the round becomes a refund |
| One backer blocked by Zama's USDC held up every result behind them | Results go out in any order, and each backer can collect their own |
| A round that paid the fund itself, or one of the dollar contracts, would have locked the money for good | Those addresses are refused |
| A project token that refused to go back to its organiser was stuck | Anyone can try the return again |
| A token could have the same code as a fixed-supply token and still hide a balance | The site trusts the record in `RoundFactory`, never the code |

A fair opening doesn't make a token safe. If its maker can create more of it, they can sell that into the pool and take the dollars. The site warns about every token that `RoundFactory` didn't make, and shows how much of the supply stays outside the pool.

## What mainnet needs

Zama plans to reach BNB Smart Chain mainnet [in 2027](https://www.zama.org/post/zama-developer-program-mainnet-season-6-build-confidential-finance-on-bnb-chain). The contracts already find Zama's addresses by chain number, and take the PancakeSwap and confidential USDC addresses when they are deployed. Before real money goes in, Neverfirst needs:

- **An outside security review** of the contracts.
- **A stricter rule for tokens.** Pool rounds only for tokens made by `RoundFactory`, with the organiser's own share locked for a time. Today the site only warns.
- **A plan for frozen dollars.** The company behind USDC can freeze the contract that holds everyone's dollars. [This happened to Zama's contract on Ethereum](https://www.zama.org/post/the-freeze-on-zamas-cusdc-contract-has-been-lifted-and-all-systems-are-back-to-normal) in May 2026, until the same court lifted its order a few days later. During a freeze, rounds could still pay and refund in private dollars, but no pool could open and nobody could turn private dollars back into USDC.
- **Legal advice** on pooling other people's money, in each country where it is offered.
- **A decision on who pays the fees.** On the testnet a pledge uses 1 to 1.4 million gas, sending one result 0.4 to 1 million, and opening a pool 5 million. Zama also charges for each encrypted input ($0.005 to $0.50) and each decryption ($0.001 to $0.10), according to [its litepaper](https://docs.zama.org/protocol/zama-protocol-litepaper).

## Folders

- `contracts/`: `NeverfirstFund.sol`, `PoolShares.sol`, `RoundFactory.sol`, tests and deployment (Hardhat 3)
- `web/`: the site (Next.js, 8 languages) and the logo files in `public/brand/`

## Run it locally

You need Node.js 22.23.4 or later.

```sh
cd contracts && npm install && npm run build && npm test
npm run node            # leave this running
npm run deploy:local    # in a second terminal
cd ../web && npm install && npm run dev
```

Open http://localhost:3210. The wallet button lists test wallets. Local mode uses Zama's plaintext test stand-in, so it proves the logic and not the encryption.

The 45 tests include random encrypted rounds and 3,000 random plain rounds, each compared with a search through every possible group. To check the tests themselves, we broke the contracts in 96 ways, one at a time. The tests noticed every one. `npm install` in `contracts/` warns about a package inside Hardhat. It's only used for development, and nothing from it is deployed.

## Deploy to BNB Smart Chain testnet

Use a new wallet that holds only test BNB.

```sh
cd web && npm run preflight           # a whole round on a private copy of the live network, costs nothing
cd ../contracts
npx hardhat keystore set DEPLOYER_PRIVATE_KEY
npm run deploy:bnb
npm run round:bnb                     # optional: two real rounds with temporary wallets
```

`preflight` uses Zama's live contracts, its live encryption service, its confidential USDC and PancakeSwap's factory. The one thing it replaces is the check of the decryption signature, because the live key holders can't sign for a private copy.

The deploy script writes the contract address to `web/.env.local`.

## Host the site

Build the `web` folder with these settings:

| Setting | Value |
|---|---|
| `NEXT_PUBLIC_NETWORK` | `bnbTestnet` |
| `NEXT_PUBLIC_CONTRACT_ADDRESS` | The address in `web/.env.local` |
| `NEXT_PUBLIC_SITE_URL` | The site's own address. Vercel fills it in by itself |
| `NEXT_PUBLIC_RPC_URL` | Optional: your own BNB testnet endpoint |
| `NEXT_PUBLIC_HIDDEN_ROUNDS` | Optional: numbers of rounds to leave out of the lists, such as `4,17`. They still open from their link |

The build downloads two fonts from Google. If it stops with "Failed to fetch … from Google Fonts", the connection dropped: run it again.

`web/next.config.ts` sends the security headers. Check that your host keeps them:

- `Content-Security-Policy` lists the only servers the page may contact: the BNB testnet endpoints, Zama's service and its key storage, and the Ethereum testnet endpoint that Zama's library uses to check those keys.
- `Cross-Origin-Opener-Policy` and `Cross-Origin-Embedder-Policy` let the browser encrypt on every processor core. Without them a pledge takes about three times as long to encrypt.

## Checked on the live network

| Contract | Address on BNB Smart Chain testnet |
| --- | --- |
| `NeverfirstFund` | [`0xdc2c6f0b57f99c4953b5a83cb042a1653900530d`](https://testnet.bscscan.com/address/0xdc2c6f0b57f99c4953b5a83cb042a1653900530d) |
| `RoundFactory` | [`0x3A7ca24e9Aa093be6138411Bc020D6aDF0B520Dd`](https://testnet.bscscan.com/address/0x3A7ca24e9Aa093be6138411Bc020D6aDF0B520Dd) |

The code at both addresses was compared with the tested build, and it is the same. On 24 December 2026 `npm run round:bnb` (in `contracts/`) played two rounds with real decryption, using temporary test wallets as backers. All 38 checks passed.

| | Pays a wallet | Opens a PancakeSwap pool |
| --- | --- | --- |
| Pledges, each with its condition | $200 at $600, $250 at $600, $160 at $300, $100 at $900 | $200, $150 and $100 at $300, $500 at $2,000 |
| Goal reached | $600 | $300 |
| Money moved | $610 | $450 and 100,000 test tokens |
| Refunded | $100 | $500 |
| Result on chain | [transaction](https://testnet.bscscan.com/tx/0x5a9ae8ee1baac5dbaf1d234e7a9b4f2737436eec804c8915c31b45919c95befb) | [transaction](https://testnet.bscscan.com/tx/0x8c78a6409183e06e75f819a7f34084c19203cd7fa4e4647b00565c2522a54178) |

One backer then cashed out their $200 of pool shares. Decrypting took 3 to 7 seconds in 17 of 18 cases, and 22 seconds once. Both rounds together cost about 0.0034 test BNB.

The same day, a person used the website with OKX Wallet to start a round, pledge to it, count it and get the pledge back. That round had one backer and needed three, so it didn't open.

An earlier version at [`0x19eec5c3f3a6431ff9ac3487e1393ac869568692`](https://testnet.bscscan.com/address/0x19eec5c3f3a6431ff9ac3487e1393ac869568692) doesn't have the fixes listed under Security. Please don't use it.
