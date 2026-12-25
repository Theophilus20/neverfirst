// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {IPersonBadge} from "./interfaces/IPersonBadge.sol";

/// @title A stand-in for Binance's BAB badge, for test networks only
/// @notice On BNB testnet only Binance can hand out its badge, so nobody could try a round
///         that needs one. Any wallet can take this one, which means it proves nothing
///         about people. On mainnet the fund must be given Binance's badge instead.
contract TestBadge is IPersonBadge {
    string public constant name = "Neverfirst Test Badge";
    string public constant symbol = "TEST-BADGE";

    uint256 public totalSupply;
    mapping(uint256 badgeId => address) private _ownerOf;
    mapping(address wallet => uint256) private _idOf;

    event Attest(address indexed to, uint256 indexed badgeId);

    error AlreadyHasBadge();
    error NoSuchBadge();

    /// @notice Take a badge. Each wallet can have one, and it can't be moved.
    function claim() external returns (uint256 badgeId) {
        if (_idOf[msg.sender] != 0) revert AlreadyHasBadge();
        badgeId = ++totalSupply;
        _idOf[msg.sender] = badgeId;
        _ownerOf[badgeId] = msg.sender;
        emit Attest(msg.sender, badgeId);
    }

    function balanceOf(address wallet) external view returns (uint256) {
        return _idOf[wallet] == 0 ? 0 : 1;
    }

    /// @dev Refuses a wallet without a badge, as the real one does.
    function tokenIdOf(address wallet) external view returns (uint256 badgeId) {
        badgeId = _idOf[wallet];
        if (badgeId == 0) revert NoSuchBadge();
    }

    function ownerOf(uint256 badgeId) external view returns (address owner) {
        owner = _ownerOf[badgeId];
        if (owner == address(0)) revert NoSuchBadge();
    }
}
