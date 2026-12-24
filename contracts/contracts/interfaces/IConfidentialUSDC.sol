// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {euint64} from "@fhevm/solidity/lib/FHE.sol";
import {IERC7984ERC20Wrapper} from "@openzeppelin/confidential-contracts/interfaces/IERC7984ERC20Wrapper.sol";

/// @dev Two functions of the deployed wrapper that the library's interface leaves out.
interface IConfidentialUSDC is IERC7984ERC20Wrapper {
    function unwrap(address from, address to, euint64 amount) external returns (bytes32 requestId);
    function unwrapRequester(bytes32 requestId) external view returns (address);
}
