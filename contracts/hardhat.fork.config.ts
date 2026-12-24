import hardhatToolboxViemPlugin from '@nomicfoundation/hardhat-toolbox-viem';
import { defineConfig } from 'hardhat/config';

/** A private copy of the live BNB testnet, for `web/scripts/preflight.mjs`. */
export default defineConfig({
  plugins: [hardhatToolboxViemPlugin],
  solidity: '0.8.27',
  chainDescriptors: {
    97: { name: 'BNB Smart Chain Testnet', hardforkHistory: { prague: { blockNumber: 0 } } },
  },
  networks: {
    node: {
      type: 'edr-simulated',
      chainId: 97,
      chainType: 'l1',
      hardfork: 'prague',
      gasPrice: 1_000_000_000n as never,
      initialBaseFeePerGas: 0,
      forking: {
        url: process.env.BNB_TESTNET_RPC_URL ?? 'https://bsc-testnet-rpc.publicnode.com',
        // A fixed block lets Hardhat keep what it fetched for the next run.
        blockNumber: process.env.FORK_BLOCK ? Number(process.env.FORK_BLOCK) : undefined,
      },
    },
  },
});
