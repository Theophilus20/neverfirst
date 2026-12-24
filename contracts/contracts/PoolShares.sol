// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {FHE, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {IPair} from "./interfaces/IPancake.sol";

/// @title Private shares in a PancakeSwap pool
/// @notice Holds a round's pool position. Backers hold encrypted shares of it,
///         which they can send privately, or cash in for their part of the pool.
contract PoolShares is ZamaBscConfig, ERC7984 {
    address public immutable fund;
    IPair public immutable pair;
    /// @notice One share for each unit of confidential USDC the group put in.
    uint64 public immutable shareTotal;
    uint256 public poolTokens;

    mapping(bytes32 requestId => address owner) public cashOutOwner;

    event CashOutRequested(bytes32 indexed requestId, address indexed owner);
    event CashedOut(bytes32 indexed requestId, address indexed owner, uint64 shares, uint256 amount0, uint256 amount1);

    error OnlyFund();
    error UnknownRequest();
    error NoPool();

    constructor(address fund_, IPair pair_, uint64 shareTotal_) ERC7984("Neverfirst pool share", "NFPOOL", "") {
        fund = fund_;
        pair = pair_;
        shareTotal = shareTotal_;
    }

    modifier onlyFund() {
        if (msg.sender != fund) revert OnlyFund();
        _;
    }

    /// @dev Called once, straight after the pool minted its position to this contract.
    function start() external onlyFund {
        poolTokens = pair.balanceOf(address(this));
        if (poolTokens == 0) revert NoPool();
    }

    function give(address to, euint64 amount) external onlyFund {
        _mint(to, amount);
    }

    /// @notice Give up shares. The amount cashed in becomes public; the rest stays private.
    function requestCashOut(externalEuint64 encShares, bytes calldata inputProof) external returns (bytes32 requestId) {
        euint64 burned = _burn(msg.sender, FHE.fromExternal(encShares, inputProof));
        FHE.makePubliclyDecryptable(burned);
        requestId = euint64.unwrap(burned);
        cashOutOwner[requestId] = msg.sender;
        emit CashOutRequested(requestId, msg.sender);
    }

    /// @notice Pay out both sides of the pool to the owner. Anyone may call this with the proof.
    function finishCashOut(bytes32 requestId, uint64 shares, bytes calldata decryptionProof) external {
        address owner = cashOutOwner[requestId];
        if (owner == address(0)) revert UnknownRequest();
        delete cashOutOwner[requestId];

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = requestId;
        FHE.checkSignatures(handles, abi.encode(shares), decryptionProof);

        uint256 amount0;
        uint256 amount1;
        uint256 part = (poolTokens * shares) / shareTotal;
        if (part != 0) {
            pair.transfer(address(pair), part);
            (amount0, amount1) = pair.burn(owner);
        }
        emit CashedOut(requestId, owner, shares, amount0, amount1);
    }
}
