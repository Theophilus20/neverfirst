// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {IPersonBadge} from "../interfaces/IPersonBadge.sol";

/// @notice A badge that anyone can hand out, take away or move, and that can misbehave.
///         For tests only.
contract HostileBadge is IPersonBadge {
    enum Trick {
        None,
        /// Answer 0 for a wallet without a badge, instead of refusing.
        Zero,
        /// Use up all the gas it is given.
        BurnGas,
        /// Call back into the fund. This is a reading call, so nothing can change.
        CallBack
    }

    mapping(address wallet => uint256) private _idOf;
    Trick public trick;
    address private _target;
    bytes private _payload;

    error NotAttested();

    function set(address wallet, uint256 badgeId) external {
        _idOf[wallet] = badgeId;
    }

    function move(address from, address to) external {
        (_idOf[to], _idOf[from]) = (_idOf[from], 0);
    }

    function setTrick(Trick trick_) external {
        trick = trick_;
    }

    function setCallBack(address target, bytes calldata payload) external {
        (trick, _target, _payload) = (Trick.CallBack, target, payload);
    }

    function tokenIdOf(address wallet) external view returns (uint256 badgeId) {
        if (trick == Trick.BurnGas) while (true) {}
        if (trick == Trick.CallBack) {
            (bool worked, ) = _target.staticcall(_payload);
            require(!worked, "the call back should fail");
        }
        badgeId = _idOf[wallet];
        if (badgeId == 0 && trick != Trick.Zero) revert NotAttested();
    }
}
