// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ParallaxCctpReceiver} from "./ParallaxCctpReceiver.sol";

interface IMessageTransmitterV2 {
    function receiveMessage(bytes calldata message, bytes calldata attestation) external returns (bool success);
}

/// @title ParallaxCctpHookReceiver
/// @notice Trustless, zero-admin Base Mainnet Circle CCTP V2 hook receiver that eliminates server
///         hot-wallet custody on Stellar -> Base stock purchases.
///
///         Any permissionless solver, keeper, or the user themselves can relay a Circle Iris
///         attestation to `receiveAndRegisterIntent` (or `receiveAndFill` in 1 atomic tx):
///         1. Circle's official `MessageTransmitterV2.receiveMessage` verifies the attestation
///            on-chain and mints native USDC directly to this contract.
///         2. Source domain (Stellar = 27) and source contract (`ParallaxCctpEntry`) are verified
///            from the authenticated CCTP V2 message header & BurnMessageV2 body.
///         3. If the user's deadline has not expired, 100% of minted USDC is escrowed into
///            `ParallaxCctpReceiver` (`0x341C...55eF`) for permissionless share-floor-protected
///            filling or self-custodial `claimRefund()`. If the deadline already passed before
///            attestation arrived, 100% of minted USDC is refunded directly to `owner`.
contract ParallaxCctpHookReceiver is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @dev Circle CCTP V2 message header offsets:
    ///      [0..4)    version (uint32)
    ///      [4..8)    sourceDomain (uint32)
    ///      [8..12)   destinationDomain (uint32)
    ///      [12..44)  nonce (bytes32)
    ///      [44..76)  sender (bytes32 - TokenMessengerMinter on source chain)
    ///      [76..108) recipient (bytes32)
    ///      [108..140) destinationCaller (bytes32)
    ///      [140..144) minFinalityThreshold (uint32)
    ///      [144..148) finalityThresholdExecuted (uint32)
    ///      [148..)   messageBody (BurnMessageV2)
    uint256 internal constant HEADER_LEN = 148;

    /// @dev Circle BurnMessageV2 fixed prefix offsets inside messageBody:
    ///      [0..4)     version (uint32)
    ///      [4..36)    burnToken (bytes32)
    ///      [36..68)   mintRecipient (bytes32)
    ///      [68..100)  amount (uint256)
    ///      [100..132) messageSender (bytes32 - Stellar ParallaxCctpEntry contract)
    ///      [132..164) maxFee (uint256)
    ///      [164..196) feeExecuted (uint256)
    ///      [196..228) expirationBlock (uint256)
    ///      [228..)    hookData (Parallax ABI-encoded HookIntent)
    uint256 internal constant BURN_BODY_PREFIX_LEN = 228;

    struct HookIntent {
        address owner;
        bytes32 tickerId;
        uint128 minSharesWad;
        uint64 deadline;
        uint32 wrapperMask;
    }

    IMessageTransmitterV2 public immutable messageTransmitter;
    IERC20 public immutable USDC;
    ParallaxCctpReceiver public immutable escrowReceiver;
    uint32 public immutable expectedSourceDomain;
    bytes32 public immutable expectedSourceContract;

    event HookEscrowed(
        bytes32 indexed transferId,
        address indexed owner,
        bytes32 indexed tickerId,
        uint256 usdcAmount,
        uint256 minSharesWad,
        uint64 deadline
    );

    event HookDirectRefunded(
        bytes32 indexed transferId,
        address indexed owner,
        uint256 usdcAmount,
        bytes32 reason
    );

    error BadParams();
    error CctpReceiveFailed();
    error MalformedMessage();
    error BadSourceDomain(uint32 got, uint32 expected);
    error BadSourceContract(bytes32 got, bytes32 expected);
    error NothingMinted();
    error IntentAmountOverflow();

    constructor(
        IMessageTransmitterV2 messageTransmitter_,
        IERC20 usdc_,
        ParallaxCctpReceiver escrowReceiver_,
        uint32 expectedSourceDomain_,
        bytes32 expectedSourceContract_
    ) {
        if (
            address(messageTransmitter_) == address(0) ||
            address(usdc_) == address(0) ||
            address(escrowReceiver_) == address(0) ||
            expectedSourceContract_ == bytes32(0)
        ) revert BadParams();

        messageTransmitter = messageTransmitter_;
        USDC = usdc_;
        escrowReceiver = escrowReceiver_;
        expectedSourceDomain = expectedSourceDomain_;
        expectedSourceContract = expectedSourceContract_;
    }

    /// @notice Permissionlessly relays a Circle CCTP V2 attestation and escrows the minted USDC
    ///         into `ParallaxCctpReceiver` under the user's on-chain signed `HookIntent`.
    function receiveAndRegisterIntent(bytes calldata message, bytes calldata attestation)
        public
        nonReentrant
        returns (bytes32 transferId, bool escrowed)
    {
        return _receiveAndRoute(message, attestation);
    }

    /// @notice Permissionless 1-tx atomic solver entry: verifies Circle attestation, mints USDC,
    ///         escrows intent, and immediately fills real shares into `owner` via `ParallaxCctpReceiver`.
    function receiveAndFill(
        bytes calldata message,
        bytes calldata attestation,
        uint256 wrapperIdx,
        address router,
        bytes calldata routeData
    ) external nonReentrant returns (bytes32 transferId, uint256 realSharesWad) {
        bool escrowed;
        (transferId, escrowed) = _receiveAndRoute(message, attestation);
        if (!escrowed) {
            return (transferId, 0);
        }
        realSharesWad = escrowReceiver.fillIntent(transferId, wrapperIdx, router, routeData);
    }

    function _receiveAndRoute(bytes calldata message, bytes calldata attestation)
        internal
        returns (bytes32 transferId, bool escrowed)
    {
        if (message.length < HEADER_LEN + BURN_BODY_PREFIX_LEN + 160) {
            revert MalformedMessage();
        }

        uint32 srcDomain = uint32(bytes4(message[4:8]));
        if (srcDomain != expectedSourceDomain) {
            revert BadSourceDomain(srcDomain, expectedSourceDomain);
        }

        uint256 bodyStart = HEADER_LEN;
        bytes32 msgSender = bytes32(message[bodyStart + 100:bodyStart + 132]);
        if (msgSender != expectedSourceContract) {
            revert BadSourceContract(msgSender, expectedSourceContract);
        }

        bytes calldata hookBytes = message[bodyStart + BURN_BODY_PREFIX_LEN:];
        HookIntent memory intent = abi.decode(hookBytes, (HookIntent));
        if (intent.owner == address(0)) revert MalformedMessage();

        uint256 balBefore = USDC.balanceOf(address(this));
        bool ok = messageTransmitter.receiveMessage(message, attestation);
        if (!ok) revert CctpReceiveFailed();

        uint256 minted = USDC.balanceOf(address(this)) - balBefore;
        if (minted == 0) revert NothingMinted();
        if (minted > type(uint128).max) revert IntentAmountOverflow();

        transferId = keccak256(message);

        // Never trap user USDC if attestation arrived after deadline or with invalid intent parameters
        if (
            intent.deadline <= block.timestamp ||
            intent.minSharesWad == 0 ||
            intent.wrapperMask == 0
        ) {
            USDC.safeTransfer(intent.owner, minted);
            emit HookDirectRefunded(transferId, intent.owner, minted, bytes32("EXPIRED_OR_INVALID"));
            return (transferId, false);
        }

        USDC.forceApprove(address(escrowReceiver), minted);
        escrowReceiver.registerIntent(
            transferId,
            intent.owner,
            intent.tickerId,
            uint128(minted),
            intent.minSharesWad,
            intent.deadline,
            intent.wrapperMask
        );

        emit HookEscrowed(
            transferId,
            intent.owner,
            intent.tickerId,
            minted,
            intent.minSharesWad,
            intent.deadline
        );
        return (transferId, true);
    }
}
