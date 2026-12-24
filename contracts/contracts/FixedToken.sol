// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title A plain token with a fixed supply
/// @notice Nobody can create more, block a wallet or take a fee. `RoundFactory` makes
///         these for new projects and remembers which ones it made.
contract FixedToken is ERC20 {
    constructor(string memory name_, string memory symbol_, uint256 supply, address owner) ERC20(name_, symbol_) {
        _mint(owner, supply);
    }
}
