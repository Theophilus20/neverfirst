// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {ERC7984ERC20Wrapper} from "@openzeppelin/confidential-contracts/token/ERC7984/extensions/ERC7984ERC20Wrapper.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice A token anyone can mint. For tests and demos only.
contract PlayToken is ERC20 {
    uint8 private immutable _places;

    constructor(string memory name_, string memory symbol_, uint8 places) ERC20(name_, symbol_) {
        _places = places;
    }

    function decimals() public view override returns (uint8) {
        return _places;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @notice Local stand-in for Zama's confidential USDC, built from the same library.
///         The owner of the real one can block a wallet or pause every transfer.
///         Here anyone can, so that tests can see what happens then.
contract LocalConfidentialUSDC is ZamaBscConfig, ERC7984ERC20Wrapper {
    mapping(address user => bool) public isBlocked;
    bool public paused;

    error WrapperBlockedAddress(address user);
    error EnforcedPause();

    constructor(IERC20 underlying_) ERC7984("Confidential USDC (Local)", "cUSDC", "") ERC7984ERC20Wrapper(underlying_) {}

    function setBlocked(address user, bool value) external {
        isBlocked[user] = value;
    }

    function setPaused(bool value) external {
        paused = value;
    }

    function finalizeUnwrap(bytes32 requestId, uint64 amount, bytes calldata proof) public override {
        if (paused) revert EnforcedPause();
        _requireNotBlocked(unwrapRequester(requestId));
        super.finalizeUnwrap(requestId, amount, proof);
    }

    function _update(address from, address to, euint64 amount) internal override returns (euint64) {
        if (paused) revert EnforcedPause();
        _requireNotBlocked(msg.sender);
        _requireNotBlocked(from);
        _requireNotBlocked(to);
        return super._update(from, to, amount);
    }

    function _requireNotBlocked(address user) private view {
        if (isBlocked[user]) revert WrapperBlockedAddress(user);
    }
}

/// @notice Stops moving once told to. For tests only.
contract StuckToken is PlayToken {
    bool public stuck;

    constructor() PlayToken("Stuck", "STUCK", 18) {}

    function setStuck(bool value) external {
        stuck = value;
    }

    function _update(address from, address to, uint256 value) internal override {
        require(!stuck, "stuck");
        super._update(from, to, value);
    }
}
