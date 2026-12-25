# Neverfirst

Neverfirst lets a group pay for something together without anyone having to go first. Each person pledges an amount with a secret condition ("take it only if we reach $5,000"). When the round closes, the contract finds the largest group whose conditions are all met, pays out that group's money in one transaction, and refunds everyone else in private.

**Try it: https://neverfirst.vercel.app** (the Practice page needs no wallet)

An entry for the Zama track of the BNB Chain Privacy Hackathon. It runs on BNB Smart Chain testnet with test money, and nobody outside the project has reviewed the contract.

## What a round can do

- **Pay a wallet**: a shared bill, a group order, a repair, a creator's next project.
- **Open a PancakeSwap pool**: the group's money and the organiser's new token become a pool in one transaction, at one price. Each member holds private pool shares and can cash out later.

## Why it has to be private

With public numbers, the same round stops working:

- People wait to see what others put in, so a slow start ends it.
- Anyone can work out how much is missing, then pledge just enough to tip the round or hold back and let others pay.
- A round that fails shows everyone how little money it raised, and from whom.

Here nobody can see those numbers, including the organiser, so waiting tells people nothing, and they can simply pledge what they would really give.

## How it works

1. The organiser sets up to 8 goals, a closing time and the smallest number of backers (3 or more). They can also ask for [one pledge per person](#one-person-one-pledge).
2. A backer's browser encrypts the amount and the condition. The contract takes the encrypted amount from the backer's confidential USDC balance and keeps it. Every pledge runs the same operations, whatever is inside.
3. For each goal, the contract keeps an encrypted total of the money that accepts it. After every pledge it opens one number to everyone: how many pledges are real, meaning that they hold at least the smallest pledge. Anyone can read it without a wallet, so nobody can make a round look popular with empty pledges.
4. After closing, `settle` picks the largest goal that is reached by the people who accept it. Only the position of that goal is decrypted. If no goal was reached, nothing shows how much money came in.
5. `publish` records that goal and the number of real pledges, with one proof from the Zama Protocol for both. The money goes to the recipient, or `openPool` unwraps it and creates the pool.
6. `deliver` sends every backer the same kind of encrypted transfer: a refund for some, zero for others. Members also get their pool shares and the organiser's private link. It works for any backers in any order, so nobody has to wait for the others.

Anyone can call every step after closing. If the pool can't be opened, the round becomes a full refund. If no result is published within 7 days, anyone can trigger a full refund. No account has special rights over the contract, and it can't be upgraded.

## One person, one pledge

An organiser with money and several wallets could back their own round to push it over a goal. To rule that out, a round can ask for badges:

- Every backer needs a badge that each person can get only once, and each badge works once per round. The contract marks the number of the badge, not the wallet, so moving the badge to another wallet doesn't help.
- The organiser needs a badge too, and it counts as used from the start.
- These rounds stay open for 72 hours at most. [Binance's rules](https://www.binance.com/en/support/faq/adbd05fe149344d59a348f82d5bf359d) let someone cancel a badge and get a new one after 72 hours, and by then the round has closed.

On mainnet the badge would be Binance's [BAB token](https://developers.binance.com/docs/babt/introduction). Binance gives one to each person it has identified, and it can't be transferred. We read the contract on BNB Smart Chain mainnet ([`0x2B09…D7c8`](https://bscscan.com/address/0x2B09d47D550061f995A3b5C6F0Fd58005215D7c8)) on 25 December 2026, and the function that `NeverfirstFund` uses answers as expected, both for wallets with a badge and for one without.

On testnet only Binance can hand out its badge, so `TestBadge` takes its place. Any wallet can get one, which means it shows how the option works and proves nothing about people.

The option can't stop an organiser from asking friends to join.

## What it uses

| Part | Job |
|---|---|
| Zama Protocol | Adds, compares and selects encrypted numbers inside the contract |
| Zama's confidential USDC (ERC-7984) | Holds and moves the money without showing amounts |
| PancakeSwap V2 | The pool that the group's money opens |
| `PoolShares` (ERC-7984) | Private pool shares, one token per round |
| `RoundFactory` | Creates the pool shares, and tokens with a fixed supply for new projects |
| Binance's BAB token (`TestBadge` on testnet) | Limits a round to one pledge per person, if the organiser wants that |

## What is private

| Fact | Who can see it |
|---|---|
| That a wallet pledged, and whether the pledge was empty | Everyone |
| Its amount and its condition | Only that wallet |
| How much money an open or failed round has | Nobody |
| Which goal was reached | Everyone |
| How many pledges are real, while the round is open and afterwards | Everyone |
| The exact total, when a wallet is paid | The recipient |
| The exact total, when a pool round reaches a goal | Everyone |
| Whether a wallet was in or refunded | Only that wallet |
| How much someone turns into private dollars, turns back, or cashes out of a pool | Everyone |

Limits:

- Turning USDC into confidential USDC shows the amount. The site offers only four fixed amounts, so everyone's look alike, and it warns people before they pledge their whole private balance. The contract can't enforce either.
- If one person owns every other wallet in the group that opened, they can subtract their own money from the total and see yours. More backers make this harder. The site suggests at least 5, and the contract requires 3.
- In a round without badges, an organiser can back their own round from other wallets. If the round pays them, that money comes straight back, so it costs them almost nothing. A goal that was reached there doesn't prove that other people gave that much.
- If the highest goal was reached and every pledge was real, everyone can tell that all the money was used. Amounts and conditions stay secret.
- Cashing out of a pool, or turning private dollars back, shows the amount. The site suggests the same few amounts to everyone, so that each one says less about its owner.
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

Zama plans to reach BNB Smart Chain mainnet [in 2027](https://www.zama.org/post/zama-developer-program-mainnet-season-6-build-confidential-finance-on-bnb-chain). The contracts already find Zama's addresses by chain number, and take the addresses of PancakeSwap, confidential USDC and the badge when they are deployed. Before real money goes in, Neverfirst needs:

- **An outside security review** of the contracts.
- **A stricter rule for tokens.** Pool rounds only for tokens made by `RoundFactory`, with the organiser's own share locked for a time. Today the site only warns.
- **A plan for frozen dollars.** The company behind USDC can freeze the contract that holds everyone's dollars. [This happened to Zama's contract on Ethereum](https://www.zama.org/post/the-freeze-on-zamas-cusdc-contract-has-been-lifted-and-all-systems-are-back-to-normal) in May 2026, until the same court lifted its order a few days later. During a freeze, rounds could still pay and refund in private dollars, but no pool could open and nobody could turn private dollars back into USDC.
- **Legal advice** on pooling other people's money, in each country where it is offered.
- **A decision on who pays the fees.** On the testnet a pledge uses 1 to 1.4 million gas, sending one result 0.4 to 1 million, and opening a pool 5 million. Zama also charges for each encrypted input ($0.005 to $0.50) and each decryption ($0.001 to $0.10), according to [its litepaper](https://docs.zama.org/protocol/zama-protocol-litepaper).

## Folders

- `contracts/`: `NeverfirstFund.sol`, `PoolShares.sol`, `RoundFactory.sol`, `TestBadge.sol`, tests and deployment (Hardhat 3)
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

The 58 tests include random encrypted rounds and 3,000 random plain rounds, each compared with a search through every possible group. To check the tests themselves, we broke the contracts in more than 130 ways, one at a time. The tests noticed every one. `npm install` in `contracts/` warns about a package inside Hardhat. It's only used for development, and nothing from it is deployed.

## Deploy to BNB Smart Chain testnet

Use a new wallet that holds only test BNB.

```sh
cd web && npm run preflight           # a whole round on a private copy of the live network, costs nothing
cd ../contracts
npx hardhat keystore set DEPLOYER_PRIVATE_KEY
npm run deploy:bnb
npm run round:bnb                     # optional: three real rounds with temporary wallets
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
| `NeverfirstFund` | [`0x7cb54c9659f0242625f221d79521ec8eb4ee5304`](https://testnet.bscscan.com/address/0x7cb54c9659f0242625f221d79521ec8eb4ee5304) |
| `RoundFactory` | [`0xf7e6f26ec34932931cb8694a1f94918aef4e9478`](https://testnet.bscscan.com/address/0xf7e6f26ec34932931cb8694a1f94918aef4e9478) |
| `TestBadge` | [`0x877c1f8b7d15df5b22f90f0667102810e37be5df`](https://testnet.bscscan.com/address/0x877c1f8b7d15df5b22f90f0667102810e37be5df) |

The code at all three addresses was compared with the tested build, and it is the same. `npm run round:bnb` (in `contracts/`) then played three rounds with real decryption, using temporary test wallets as backers. All 45 checks passed on 25 December 2026.

| | Pays a wallet | Opens a PancakeSwap pool | Nobody joins |
| --- | --- | --- | --- |
| Pledges, each with its condition | $200 at $600, $250 at $600, $160 at $300, $1 at $600 | $200, $150 and $100 at $300, $500 at $2,000 | None |
| Smallest pledge allowed | $5 | $5 | $5 |
| One pledge per person | Yes, with test badges | No | No |
| Real pledges, read without a wallet while the round was open | 3 of 4 | 4 of 4 | None to read |
| Real pledges, recorded after counting | 3 of 4 | 4 of 4 | 0 of 0 |
| Goal reached | $600 | $300 | None |
| Money moved | $610 | $450 and 100,000 test tokens | None |
| Refunded | $1 | $500 | Nothing to refund |
| Result on chain | [transaction](https://testnet.bscscan.com/tx/0x4ca5c0d135d2ffc84ba18187200cd297485fb0accead26a91951bafd4418fcec) | [transaction](https://testnet.bscscan.com/tx/0x035b7200f3c2bdce1db3ba7a725cdd74f7b86aa449b07ef9850f4e2f434d3d93) | [transaction](https://testnet.bscscan.com/tx/0x7c7cc508593493dd304b3dce946946dde0f925717f8a096ab68d845adf69bbd5) |

A wallet without a badge was refused in the first round. After the pool opened, one backer cashed out their $200 of pool shares. Each of the 21 decryptions took between 4 and 28 seconds. Playing the three rounds cost about 0.003 test BNB, and deploying the contracts about 0.004.

### Earlier versions

- [`0xfa65280f4d708dd6fb5fc416fdebda30d335410e`](https://testnet.bscscan.com/address/0xfa65280f4d708dd6fb5fc416fdebda30d335410e) works, but shows how many pledges were real only after the count, and has no option for one pledge per person. Its rounds closed on 24 December, while Zama had [a delay in decryption on BNB testnet](https://status.zama.org/incident/1165879). No result could be read for a few hours. The money stayed in the contract, and the rounds finished once decryption worked again.
- [`0xdc2c6f0b57f99c4953b5a83cb042a1653900530d`](https://testnet.bscscan.com/address/0xdc2c6f0b57f99c4953b5a83cb042a1653900530d) works, but doesn't show how many pledges were real. On 24 December a person used it through the website with OKX Wallet to start a round, pledge to it, count it and get the pledge back. That round had one backer and needed three, so it didn't open.
- [`0x19eec5c3f3a6431ff9ac3487e1393ac869568692`](https://testnet.bscscan.com/address/0x19eec5c3f3a6431ff9ac3487e1393ac869568692) doesn't have the fixes listed under Security. Please don't use it.
