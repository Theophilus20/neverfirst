// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {FixedToken} from "./FixedToken.sol";
import {IPair} from "./interfaces/IPancake.sol";
import {PoolShares} from "./PoolShares.sol";

/// @title Makes the smaller contracts that rounds use
/// @dev   Kept apart so the fund contract stays within the size limit.
contract RoundFactory {
    /// @notice Whether a token was made here, so its supply is known to be fixed.
    ///         Looking at a token's code is not enough. A cheat can give a token the
    ///         same code and still start it with a hidden balance.
    mapping(address token => bool) public isFixedToken;

    event TokenMade(address indexed token, address indexed owner);

    function createShares(IPair pair, uint64 shareTotal) external returns (PoolShares) {
        return new PoolShares(msg.sender, pair, shareTotal);
    }

    /// @notice Make a token with a fixed supply, all of it for the caller.
    function createToken(string calldata name, string calldata symbol, uint256 supply) external returns (FixedToken made) {
        made = new FixedToken(name, symbol, supply, msg.sender);
        isFixedToken[address(made)] = true;
        emit TokenMade(address(made), msg.sender);
    }
}
