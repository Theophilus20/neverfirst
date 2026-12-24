// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPair} from "../interfaces/IPancake.sol";
import {FixedToken} from "../FixedToken.sol";
import {PlayToken} from "./LocalTokens.sol";

interface ISkim {
    function skim(address to) external;
}

/// @notice A project token that attacks from inside its own transfers. For tests only.
contract HostileToken is PlayToken {
    enum Trick {
        None,
        /// Take the new pool's first shares while the fund is still filling it.
        TakeShares,
        /// Pull the dollars back out of the new pool.
        SkimDollars,
        /// Answer with a lot of data.
        Bomb,
        /// Use up all the gas it is given.
        BurnGas,
        /// Call back into the fund.
        CallBack,
        /// Keep one part in ten of every transfer.
        TakeFee
    }

    IERC20 private immutable _dollars;
    address private immutable _thief;
    Trick public trick;
    address private _target;
    bytes private _payload;
    bool public calledBack;

    constructor(IERC20 dollars) PlayToken("Hostile", "HOST", 18) {
        _dollars = dollars;
        _thief = msg.sender;
    }

    function setTrick(Trick trick_) external {
        trick = trick_;
    }

    function setCallBack(address target, bytes calldata payload) external {
        (trick, _target, _payload) = (Trick.CallBack, target, payload);
    }

    function transferFrom(address from, address to, uint256 value) public override returns (bool) {
        if (trick == Trick.CallBack) _callBack();
        if (trick == Trick.TakeFee) {
            _transfer(from, address(this), value / 10);
            value -= value / 10;
        }
        return super.transferFrom(from, to, value);
    }

    function transfer(address to, uint256 value) public override returns (bool) {
        Trick t = trick;
        if (t == Trick.CallBack) _callBack();
        if (t == Trick.BurnGas) while (true) {}
        if (t == Trick.Bomb) {
            assembly {
                return(0, 200000)
            }
        }
        if (t == Trick.TakeFee) {
            _transfer(msg.sender, address(this), value / 10);
            return super.transfer(to, value - value / 10);
        }
        if (to.code.length == 0) return super.transfer(to, value);
        if (t == Trick.TakeShares) {
            super.transfer(to, value);
            _dollars.transfer(to, 5e6);
            IPair(to).mint(_thief);
            // Crumbs, so that the fund's own mint still goes through.
            _dollars.transfer(to, 1e6);
            _mint(to, 1e18);
            return true;
        }
        if (t == Trick.SkimDollars) {
            trick = Trick.None;
            ISkim(to).skim(_thief);
            _dollars.transfer(to, 1e6);
        }
        return super.transfer(to, value);
    }

    function _callBack() private {
        trick = Trick.None;
        (calledBack, ) = _target.call(_payload);
    }
}

/// @notice Looks exactly like a `FixedToken`, but starts with a hidden balance. For tests only.
contract DisguisedToken {
    mapping(address account => uint256) private _balances;
    mapping(address account => mapping(address spender => uint256)) private _allowances;
    uint256 private _totalSupply;

    constructor(address cheat, uint256 shown) {
        _totalSupply = shown;
        _balances[cheat] = shown * 1000;
        // Whatever a constructor returns becomes the contract's code.
        bytes memory code = type(FixedToken).runtimeCode;
        assembly {
            return(add(code, 32), mload(code))
        }
    }
}
