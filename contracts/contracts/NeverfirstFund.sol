// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {FHE, ebool, euint8, euint32, euint64, euint256, externalEuint8, externalEuint64, externalEuint256} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {IConfidentialUSDC} from "./interfaces/IConfidentialUSDC.sol";
import {IPairFactory, IPair} from "./interfaces/IPancake.sol";
import {IPersonBadge} from "./interfaces/IPersonBadge.sol";
import {PoolShares} from "./PoolShares.sol";
import {RoundFactory} from "./RoundFactory.sol";

/// @title Neverfirst Fund
/// @notice Money that only moves together. Each backer locks an encrypted
///         amount with an encrypted condition: "take it only if the total
///         reaches this goal". The round opens at the largest goal that can be
///         met by people who accept it. Everyone else gets their money back,
///         and nobody can see who was in and who was not.
///
/// @dev    For every goal the contract keeps two encrypted tallies: the money
///         and the number of backers who accept that goal. Anyone happy with a
///         smaller goal is happy with a larger one, so both tallies only grow
///         along the ladder, and the largest goal that passes gives the largest
///         possible group.
contract NeverfirstFund is ZamaBscConfig, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    enum State {
        None,
        Open,
        Settled,
        /// The group is found and its money is being turned into plain USDC.
        Unwrapping,
        Opened,
        Refunding
    }

    struct NewRound {
        string title;
        string about;
        uint64 closesAt;
        /// Totals a backer can ask for, smallest first, in confidential units.
        uint64[] goals;
        /// Pledges below this are returned and never counted.
        uint64 minPledge;
        /// A round needs this many backers as well as the money.
        uint8 minBackers;
        /// Receives the money. Zero for a pool round.
        address recipient;
        /// For a pool round: the token to pair with the money, and how much.
        address poolToken;
        uint256 poolTokenAmount;
        /// Optional private link, encrypted with the room key.
        bytes roomBox;
        /// Every backer needs a badge that each person can have only one of. The organiser
        /// needs one too, and it counts as used, so they can't join from another wallet.
        bool onePerPerson;
    }

    struct Round {
        address organiser;
        uint64 closesAt;
        State state;
        uint8 minBackers;
        uint8 step;
        address recipient;
        uint64 minPledge;
        address poolToken;
        uint32 delivered;
        bool tokenReturned;
        uint32 realPledges;
        bool counted;
        bool onePerPerson;
        uint256 poolTokenAmount;
        bytes32 unwrapId;
        PoolShares shares;
        euint8 encStep;
        euint32 encRealPledges;
        euint64 encTotal;
        euint256 roomKey;
        uint64[] goals;
        euint64[8] money;
        euint32[8] people;
        address[] backers;
        string title;
        string about;
        bytes roomBox;
    }

    struct Pledge {
        euint64 amount;
        euint8 step;
        ebool isIn;
        euint256 roomKey;
    }

    struct RoundView {
        address organiser;
        address recipient;
        address poolToken;
        address shares;
        uint64 closesAt;
        uint64 minPledge;
        uint256 poolTokenAmount;
        State state;
        uint8 minBackers;
        uint8 step;
        /// Wallets that pledged. Some of these pledges may be empty.
        uint32 backers;
        /// Pledges that held the smallest amount or more. Recorded once `counted` is true.
        /// Before that, anyone can decrypt `encRealPledges`, which is new after every pledge.
        uint32 realPledges;
        bool counted;
        bool onePerPerson;
        uint32 delivered;
        uint64[] goals;
        string title;
        string about;
        bytes roomBox;
        bytes32 encStep;
        bytes32 encRealPledges;
        bytes32 unwrapId;
        bytes32 encTotal;
    }

    uint256 public constant MAX_GOALS = 8;
    /// @dev With fewer backers the opening itself would show who paid what.
    uint256 public constant MIN_BACKERS = 3;
    uint256 public constant MAX_DURATION = 60 days;
    /// @dev Someone who cancels a Binance badge can get a new one, for another wallet, after
    ///      72 hours. A round that needs badges is never open for longer than that.
    uint256 public constant MAX_BADGE_DURATION = 72 hours;
    /// @dev If a result is never published, everyone can be refunded after this.
    uint256 public constant RESCUE_DELAY = 7 days;
    uint8 private constant NO = 255;
    uint256 private constant SEED_GAS = 8_000_000;

    /// @notice Zama's confidential USDC on this network.
    IConfidentialUSDC public immutable token;
    IERC20 public immutable plainToken;
    uint256 private immutable _rate;
    IPairFactory public immutable pairFactory;
    /// @notice Makes pool shares, and tokens whose supply is known to be fixed.
    RoundFactory public immutable factory;
    /// @notice Shows that a wallet belongs to one identified person. On mainnet this is
    ///         Binance's BAB badge. On testnet it is a stand-in that any wallet can take.
    IPersonBadge public immutable badge;

    uint256 public roundCount;
    mapping(uint256 roundId => Round) private _rounds;
    mapping(uint256 roundId => mapping(address wallet => Pledge)) private _pledges;
    /// @notice Whether a backer has been sent their result.
    mapping(uint256 roundId => mapping(address wallet => bool)) public isDelivered;
    mapping(address wallet => uint256[]) private _pledgedTo;
    /// @notice Whether a badge has already been used in a round, by its organiser or a backer.
    mapping(uint256 roundId => mapping(uint256 badgeId => bool)) public isBadgeUsed;

    event RoundCreated(uint256 indexed roundId, address indexed organiser, string title);
    event Pledged(uint256 indexed roundId, address indexed wallet);
    event Settled(uint256 indexed roundId, bytes32 encStep, bytes32 encRealPledges);
    event Counted(uint256 indexed roundId, uint32 realPledges);
    event Opened(uint256 indexed roundId, uint64 goal);
    event PoolOpened(uint256 indexed roundId, address pair, address shares, uint256 plainAmount);
    event NotOpened(uint256 indexed roundId);
    event Delivered(uint256 indexed roundId, uint256 delivered);

    error BadRound();
    error BadClosingTime();
    error BadGoals();
    error PoolExists();
    error WrongState(State state);
    error AlreadyPledged();
    error OwnRound();
    error RoundClosed();
    error RoundStillOpen();
    error NothingToDeliver();
    error NothingToReturn();
    error MoreGasNeeded();
    error OnlySelf();
    error NoBadge();
    error BadgeUsed();

    constructor(IConfidentialUSDC token_, IPairFactory pairFactory_, RoundFactory factory_, IPersonBadge badge_) {
        token = token_;
        plainToken = IERC20(token_.underlying());
        _rate = token_.rate();
        pairFactory = pairFactory_;
        factory = factory_;
        badge = badge_;
    }

    function createRound(
        NewRound calldata n,
        externalEuint256 encRoomKey,
        bytes calldata inputProof
    ) external nonReentrant returns (uint256 roundId) {
        if (n.closesAt <= block.timestamp || n.closesAt > block.timestamp + MAX_DURATION) revert BadClosingTime();
        // Bytes, not letters. Chinese needs three for each one.
        if (bytes(n.title).length == 0 || bytes(n.title).length > 180) revert BadRound();
        if (bytes(n.about).length > 1200 || n.roomBox.length > 1024) revert BadRound();
        if (n.minBackers < MIN_BACKERS || n.minPledge == 0) revert BadRound();
        bool isPool = n.poolToken != address(0);
        // Exactly one place for the money to go.
        if (isPool == (n.recipient != address(0)) || isPool != (n.poolTokenAmount != 0)) revert BadRound();
        // Money sent to these could never be moved again.
        if (n.recipient == address(this) || n.recipient == address(token) || n.recipient == address(plainToken)) revert BadRound();

        roundId = ++roundCount;
        Round storage r = _rounds[roundId];
        r.organiser = msg.sender;
        r.closesAt = n.closesAt;
        r.state = State.Open;
        r.minBackers = n.minBackers;
        r.minPledge = n.minPledge;
        r.recipient = n.recipient;
        r.title = n.title;
        r.about = n.about;
        _setGoals(r, n.goals);
        if (n.onePerPerson) {
            if (n.closesAt > block.timestamp + MAX_BADGE_DURATION) revert BadClosingTime();
            r.onePerPerson = true;
            _useBadge(roundId, msg.sender);
        }

        if (n.roomBox.length != 0) {
            r.roomBox = n.roomBox;
            r.roomKey = FHE.fromExternal(encRoomKey, inputProof);
            FHE.allowThis(r.roomKey);
        }
        if (isPool) _takePoolToken(r, n.poolToken, n.poolTokenAmount);

        emit RoundCreated(roundId, msg.sender, n.title);
    }

    function _setGoals(Round storage r, uint64[] calldata goals) private {
        uint256 count = goals.length;
        if (count == 0 || count > MAX_GOALS) revert BadGoals();
        euint64 noMoney = FHE.asEuint64(0);
        euint32 nobody = FHE.asEuint32(0);
        FHE.allowThis(noMoney);
        FHE.allowThis(nobody);
        uint64 previous;
        for (uint256 i; i < count; ++i) {
            if (goals[i] <= previous) revert BadGoals();
            previous = goals[i];
            r.money[i] = noMoney;
            r.people[i] = nobody;
        }
        r.goals = goals;
    }

    /// @dev Only for a token that has no pool yet, so the round sets the price.
    function _takePoolToken(Round storage r, address poolToken, uint256 amount) private {
        if (poolToken == address(plainToken) || poolToken == address(token)) revert BadRound();
        address pair = pairFactory.getPair(poolToken, address(plainToken));
        if (pair != address(0) && IPair(pair).totalSupply() != 0) revert PoolExists();
        uint256 before = IERC20(poolToken).balanceOf(address(this));
        IERC20(poolToken).safeTransferFrom(msg.sender, address(this), amount);
        r.poolToken = poolToken;
        r.poolTokenAmount = IERC20(poolToken).balanceOf(address(this)) - before;
    }

    /// @dev The badge's number is marked, not the wallet, so moving it to another wallet
    ///      doesn't help.
    function _useBadge(uint256 roundId, address wallet) private {
        uint256 badgeId;
        try badge.tokenIdOf(wallet) returns (uint256 found) {
            badgeId = found;
        } catch {}
        if (badgeId == 0) revert NoBadge();
        if (isBadgeUsed[roundId][badgeId]) revert BadgeUsed();
        isBadgeUsed[roundId][badgeId] = true;
    }

    /// @notice Lock an encrypted amount with an encrypted condition. Needs this
    ///         contract to be an operator of the wallet's confidential USDC.
    /// @param encStep position of the smallest goal the backer accepts. Any
    ///        value past the last goal means "never", so the money comes back.
    /// @dev   Anyone can decrypt how many pledges are real so far, so an empty one shows at
    ///        once. Amounts, conditions and the money raised stay secret.
    function pledge(
        uint256 roundId,
        externalEuint64 encAmount,
        externalEuint8 encStep,
        bytes calldata inputProof
    ) external nonReentrant {
        Round storage r = _rounds[roundId];
        if (r.state != State.Open) revert WrongState(r.state);
        if (block.timestamp > r.closesAt) revert RoundClosed();
        if (msg.sender == r.organiser || msg.sender == r.recipient) revert OwnRound();
        Pledge storage p = _pledges[roundId][msg.sender];
        if (FHE.isInitialized(p.amount)) revert AlreadyPledged();
        if (r.onePerPerson) _useBadge(roundId, msg.sender);

        euint64 amount = FHE.fromExternal(encAmount, inputProof);
        FHE.allowTransient(amount, address(token));
        // What really arrived: zero if the wallet did not hold enough.
        amount = token.confidentialTransferFrom(msg.sender, address(this), amount);

        euint8 step = FHE.select(
            FHE.ge(amount, r.minPledge),
            FHE.fromExternal(encStep, inputProof),
            FHE.asEuint8(NO)
        );
        p.amount = amount;
        p.step = step;
        FHE.allowThis(amount);
        FHE.allowThis(step);
        FHE.allow(amount, msg.sender);
        FHE.allow(step, msg.sender);
        r.backers.push(msg.sender);
        _pledgedTo[msg.sender].push(roundId);
        _count(r, amount, step);

        emit Pledged(roundId, msg.sender);
    }

    function _count(Round storage r, euint64 amount, euint8 step) private {
        euint64 noMoney = FHE.asEuint64(0);
        uint256 count = r.goals.length;
        for (uint256 i; i < count; ++i) {
            ebool accepts = FHE.le(step, uint8(i));
            r.money[i] = FHE.add(r.money[i], FHE.select(accepts, amount, noMoney));
            r.people[i] = FHE.add(r.people[i], FHE.asEuint32(accepts));
            FHE.allowThis(r.money[i]);
            FHE.allowThis(r.people[i]);
        }
        // Every real pledge accepts the last goal, so its tally counts them all.
        r.encRealPledges = r.people[count - 1];
        FHE.makePubliclyDecryptable(r.encRealPledges);
    }

    /// @notice Find the largest goal that works. Anyone may call this after closing.
    /// @dev    That goal becomes public. How many pledges were real is public already.
    ///         How many people were in the group stays secret, unless the last goal
    ///         is the one that was reached: then every real pledge was in it.
    function settle(uint256 roundId) external {
        Round storage r = _rounds[roundId];
        if (r.state != State.Open) revert WrongState(r.state);
        if (block.timestamp <= r.closesAt) revert RoundStillOpen();
        r.state = State.Settled;

        // One more than the winning position, and 0 if no goal works.
        euint8 step = FHE.asEuint8(0);
        euint64 total = FHE.asEuint64(0);
        uint256 count = r.goals.length;
        for (uint256 i; i < count; ++i) {
            ebool passes = FHE.and(FHE.ge(r.money[i], r.goals[i]), FHE.ge(r.people[i], uint32(r.minBackers)));
            step = FHE.select(passes, FHE.asEuint8(uint8(i + 1)), step);
            total = FHE.select(passes, r.money[i], total);
        }
        euint32 realPledges = r.people[count - 1];
        r.encStep = step;
        r.encTotal = total;
        r.encRealPledges = realPledges;
        FHE.allowThis(step);
        FHE.allowThis(total);
        FHE.makePubliclyDecryptable(step);
        FHE.makePubliclyDecryptable(realPledges);

        emit Settled(roundId, FHE.toBytes32(step), FHE.toBytes32(realPledges));
    }

    /// @notice Record the result with the proof from the decryption network,
    ///         and send the money on its way.
    /// @param decryptionProof one proof for both numbers: `encStep`, then `encRealPledges`.
    function publish(
        uint256 roundId,
        uint8 step,
        uint32 realPledges,
        bytes calldata decryptionProof
    ) external nonReentrant {
        Round storage r = _rounds[roundId];
        if (r.state != State.Settled) revert WrongState(r.state);
        bytes32[] memory handles = new bytes32[](2);
        handles[0] = FHE.toBytes32(r.encStep);
        handles[1] = FHE.toBytes32(r.encRealPledges);
        FHE.checkSignatures(handles, abi.encode(step, realPledges), decryptionProof);

        r.realPledges = realPledges;
        r.counted = true;
        emit Counted(roundId, realPledges);

        if (step == 0) {
            _refundAll(roundId, r);
            return;
        }
        r.step = step;
        emit Opened(roundId, r.goals[step - 1]);

        FHE.allowTransient(r.encTotal, address(token));
        if (r.poolToken == address(0)) {
            r.state = State.Opened;
            FHE.allow(r.encTotal, r.recipient);
            token.confidentialTransfer(r.recipient, r.encTotal);
        } else {
            r.state = State.Unwrapping;
            r.unwrapId = token.unwrap(address(this), address(this), r.encTotal);
        }
    }

    /// @notice Open the PancakeSwap pool with the group's money. If that cannot
    ///         be done, the round turns into a full refund instead.
    function openPool(uint256 roundId, uint64 total, bytes calldata decryptionProof) external nonReentrant {
        Round storage r = _rounds[roundId];
        if (r.state != State.Unwrapping) revert WrongState(r.state);
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = r.unwrapId;
        FHE.checkSignatures(handles, abi.encode(total), decryptionProof);
        // Someone else may already have finished the unwrap for us.
        if (token.unwrapRequester(r.unwrapId) != address(0)) {
            token.finalizeUnwrap(r.unwrapId, total, decryptionProof);
        }
        // Without this check a caller could force the refund by sending too little gas.
        if (gasleft() < SEED_GAS + 1_500_000) revert MoreGasNeeded();

        try this.seedPool{gas: SEED_GAS}(roundId, total) returns (PoolShares shares, address pair) {
            r.shares = shares;
            r.state = State.Opened;
            emit PoolOpened(roundId, pair, address(shares), uint256(total) * _rate);
        } catch {
            plainToken.forceApprove(address(token), uint256(total) * _rate);
            token.wrap(address(this), uint256(total) * _rate);
            r.step = 0;
            _refundAll(roundId, r);
        }
    }

    /// @dev Called by this contract only, so that every step can be undone together.
    ///      The project's token may be hostile, and its code runs when it moves. So it
    ///      moves first, while the pool holds none of the group's dollars. After that
    ///      the pool only reads its balance, which can't change anything.
    function seedPool(uint256 roundId, uint64 total) external returns (PoolShares shares, address pair) {
        if (msg.sender != address(this)) revert OnlySelf();
        Round storage r = _rounds[roundId];
        pair = pairFactory.getPair(r.poolToken, address(plainToken));
        if (pair == address(0)) pair = pairFactory.createPair(r.poolToken, address(plainToken));
        shares = factory.createShares(IPair(pair), total);
        IERC20(r.poolToken).safeTransfer(pair, r.poolTokenAmount);
        if (IPair(pair).totalSupply() != 0) revert PoolExists();
        plainToken.safeTransfer(pair, uint256(total) * _rate);
        IPair(pair).mint(address(shares));
        shares.start();
    }

    /// @notice If no result was published in time, let everyone have their money back.
    function rescue(uint256 roundId) external nonReentrant {
        Round storage r = _rounds[roundId];
        if (r.state != State.Open && r.state != State.Settled) revert WrongState(r.state);
        if (block.timestamp <= r.closesAt + RESCUE_DELAY) revert RoundStillOpen();
        _refundAll(roundId, r);
    }

    function _refundAll(uint256 roundId, Round storage r) private {
        r.state = State.Refunding;
        emit NotOpened(roundId);
        // A broken token must not be able to hold up the refunds.
        if (r.poolToken != address(0)) try this.returnToken{gas: 250_000}(roundId) {} catch {}
    }

    /// @notice Give the organiser of a refunded round their token back. The refund
    ///         does this by itself. If the token refused, anyone can try again.
    function returnToken(uint256 roundId) external {
        Round storage r = _rounds[roundId];
        if (r.state != State.Refunding || r.poolToken == address(0) || r.tokenReturned) revert NothingToReturn();
        r.tokenReturned = true;
        IERC20(r.poolToken).safeTransfer(r.organiser, r.poolTokenAmount);
    }

    /// @notice Send these backers their results. Every backer gets the same
    ///         encrypted transfers, so nothing shows who was in.
    /// @dev    Anyone may call this for any of them, in any order. Zama's token can
    ///         refuse a wallet, and that must never hold up the other backers.
    function deliver(uint256 roundId, address[] calldata wallets) external nonReentrant {
        Round storage r = _rounds[roundId];
        if (r.state != State.Opened && r.state != State.Refunding) revert WrongState(r.state);
        bool opened = r.state == State.Opened;
        uint32 sent;
        for (uint256 i; i < wallets.length; ++i) {
            address wallet = wallets[i];
            Pledge storage p = _pledges[roundId][wallet];
            // Two people may be sending results at once, so a wallet that has its result is skipped.
            if (isDelivered[roundId][wallet] || !FHE.isInitialized(p.amount)) continue;
            isDelivered[roundId][wallet] = true;
            ++sent;
            if (opened) _deliverOpened(r, p, wallet);
            else _sendBack(wallet, p.amount);
        }
        if (sent == 0) revert NothingToDeliver();
        r.delivered += sent;
        emit Delivered(roundId, r.delivered);
    }

    function _deliverOpened(Round storage r, Pledge storage p, address wallet) private {
        euint64 noMoney = FHE.asEuint64(0);
        ebool isIn = FHE.lt(p.step, r.step);
        p.isIn = isIn;
        FHE.allowThis(isIn);
        FHE.allow(isIn, wallet);
        _sendBack(wallet, FHE.select(isIn, noMoney, p.amount));

        if (address(r.shares) != address(0)) {
            euint64 kept = FHE.select(isIn, p.amount, noMoney);
            FHE.allowTransient(kept, address(r.shares));
            r.shares.give(wallet, kept);
        }
        if (r.roomBox.length != 0) {
            euint256 key = FHE.select(isIn, r.roomKey, FHE.asEuint256(0));
            p.roomKey = key;
            FHE.allowThis(key);
            FHE.allow(key, wallet);
        }
    }

    function _sendBack(address wallet, euint64 amount) private {
        FHE.allowTransient(amount, address(token));
        token.confidentialTransfer(wallet, amount);
    }

    function getRound(uint256 roundId) external view returns (RoundView memory v) {
        Round storage r = _rounds[roundId];
        v.organiser = r.organiser;
        v.recipient = r.recipient;
        v.poolToken = r.poolToken;
        v.shares = address(r.shares);
        v.closesAt = r.closesAt;
        v.minPledge = r.minPledge;
        v.poolTokenAmount = r.poolTokenAmount;
        v.state = r.state;
        v.minBackers = r.minBackers;
        v.step = r.step;
        v.backers = uint32(r.backers.length);
        v.realPledges = r.realPledges;
        v.counted = r.counted;
        v.onePerPerson = r.onePerPerson;
        v.delivered = r.delivered;
        v.goals = r.goals;
        v.title = r.title;
        v.about = r.about;
        v.roomBox = r.roomBox;
        v.encStep = euint8.unwrap(r.encStep);
        v.encRealPledges = euint32.unwrap(r.encRealPledges);
        v.unwrapId = r.unwrapId;
        v.encTotal = euint64.unwrap(r.encTotal);
    }

    /// @notice Encrypted handles. Only the backer can decrypt them.
    function getPledge(uint256 roundId, address wallet) external view returns (Pledge memory) {
        return _pledges[roundId][wallet];
    }

    /// @notice Up to `count` backers from position `from`, and whether each has been sent their result.
    function getBackers(
        uint256 roundId,
        uint256 from,
        uint256 count
    ) external view returns (address[] memory wallets, bool[] memory delivered) {
        address[] storage all = _rounds[roundId].backers;
        uint256 left = from < all.length ? all.length - from : 0;
        if (count > left) count = left;
        wallets = new address[](count);
        delivered = new bool[](count);
        for (uint256 i; i < count; ++i) {
            wallets[i] = all[from + i];
            delivered[i] = isDelivered[roundId][wallets[i]];
        }
    }

    function getPledgedTo(address wallet) external view returns (uint256[] memory) {
        return _pledgedTo[wallet];
    }
}
