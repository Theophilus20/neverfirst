// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

/// @dev The part of Binance's BAB badge that Neverfirst uses. Binance gives each person it
///      has identified one badge, which can't be moved to another wallet.
interface IPersonBadge {
    /// @return the number of this wallet's badge. Reverts if it has none.
    function tokenIdOf(address wallet) external view returns (uint256);
}
