import fhevmPlugin from '@fhevm/hardhat-plugin-v3';
import hardhatToolboxViemPlugin from '@nomicfoundation/hardhat-toolbox-viem';
import { configVariable, defineConfig } from 'hardhat/config';

export default defineConfig({
  plugins: [hardhatToolboxViemPlugin, fhevmPlugin],
  solidity: {
    version: '0.8.27',
    settings: { evmVersion: 'cancun', optimizer: { enabled: true, runs: 800 } },
  },
  networks: {
    bnbTestnet: {
      type: 'http',
      chainType: 'l1',
      chainId: 97,
      url: process.env.BNB_TESTNET_RPC_URL ?? 'https://bsc-testnet-rpc.publicnode.com',
      accounts: [configVariable('DEPLOYER_PRIVATE_KEY')],
    },
  },
});
