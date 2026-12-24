// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface ITokenMessengerV2 {
    function depositForBurnWithHook(
        uint256 amount,
        uint32 destinationDomain,
        bytes32 mintRecipient,
        address burnToken,
        bytes32 destinationCaller,
        uint256 maxFee,
        uint32 minFinalityThreshold,
        bytes calldata hookData
    ) external;
}

/// @title ParallaxBaseReverseRouter (v2 — Hardened, Pinned Swap Router)
/// @notice Immutable, zero-admin, zero-custody 1-click Base Mainnet reverse stock router.
///         In ONE single user transaction:
///           1. Pulls tokenized stock (e.g. NVDAc) from msg.sender
///           2. Swaps stock -> Base native USDC ONLY via the pinned immutable `SWAP_ROUTER`
///              (KyberSwap MetaAggregationRouterV2: 0x6131B5fae19EA4f9D964eAc0408E4408b66337b5)
///              — never accepts a caller-supplied arbitrary call target!
///           3. Enforces exact post-swap `usdcReceived >= minUsdcOut`
///           4. Burns 100% of received USDC on Circle CCTP V2 `depositForBurnWithHook` directly to
///              Circle's official Stellar Mainnet `CctpForwarder` (`CBZL2…DF5T`) for G… delivery.
///         Leaves 0 stock and 0 USDC in the contract at the end of every call.
contract ParallaxBaseReverseRouter is ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint32 public constant STELLAR_DOMAIN = 27;

    /// @notice Base Mainnet Circle USDC (0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913)
    IERC20 public immutable USDC;

    /// @notice Base Mainnet Circle CCTP V2 TokenMessengerV2 (0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d)
    ITokenMessengerV2 public immutable TOKEN_MESSENGER_V2;

    /// @notice Pinned DEX aggregator router (KyberSwap MetaAggregationRouterV2 on Base Mainnet)
    address public immutable SWAP_ROUTER;

    /// @notice Circle's official Stellar Mainnet CctpForwarder contract ID as bytes32:
    ///         CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T
    bytes32 public immutable STELLAR_CCTP_FORWARDER;

    event ReverseStockBurnedToStellar(
        address indexed seller,
        address indexed stockToken,
        uint256 stockAmount,
        uint256 usdcBurned,
        uint256 maxCctpFee,
        bytes stellarHookData
    );

    error BadParams();
    error BadStellarHook();
    error SwapFailed();
    error SlippageExceeded(uint256 usdcReceived, uint256 minUsdcOut);

    constructor(
        IERC20 usdc_,
        ITokenMessengerV2 tokenMessengerV2_,
        address swapRouter_,
        bytes32 stellarCctpForwarder_
    ) {
        if (
            address(usdc_) == address(0) || address(tokenMessengerV2_) == address(0)
                || swapRouter_ == address(0) || swapRouter_ == address(usdc_)
                || swapRouter_ == address(tokenMessengerV2_) || stellarCctpForwarder_ == bytes32(0)
        ) revert BadParams();
        USDC = usdc_;
        TOKEN_MESSENGER_V2 = tokenMessengerV2_;
        SWAP_ROUTER = swapRouter_;
        STELLAR_CCTP_FORWARDER = stellarCctpForwarder_;
    }

    /// @notice Atomically swaps a Base tokenized stock into USDC via the pinned SWAP_ROUTER and burns
    ///         it over Circle CCTP V2 addressed to Circle's Stellar CctpForwarder carrying the user's
    ///         Stellar G…/C…/M… hook.
    function sellStockToStellar(
        IERC20 stockToken,
        uint256 stockAmount,
        bytes calldata swapData,
        uint256 minUsdcOut,
        uint256 maxCctpFee,
        uint32 minFinalityThreshold,
        bytes calldata stellarHookData
    ) external nonReentrant returns (uint256 usdcBurned) {
        if (
            address(stockToken) == address(0) || address(stockToken) == address(USDC)
                || address(stockToken) == SWAP_ROUTER || address(stockToken) == address(TOKEN_MESSENGER_V2)
                || stockAmount == 0 || swapData.length == 0 || minUsdcOut == 0
        ) revert BadParams();

        _validateStellarForwardHook(stellarHookData);

        uint256 usdcBefore = USDC.balanceOf(address(this));
        uint256 stockBefore = stockToken.balanceOf(address(this));

        // 1. Pull exact stock amount from seller
        stockToken.safeTransferFrom(msg.sender, address(this), stockAmount);

        // 2. Approve ONLY pinned SWAP_ROUTER for exact amount and execute swap -> Base USDC
        stockToken.forceApprove(SWAP_ROUTER, stockAmount);
        (bool ok,) = SWAP_ROUTER.call(swapData);
        stockToken.forceApprove(SWAP_ROUTER, 0);
        if (!ok) revert SwapFailed();

        // Refund any unspent stock dust back to seller
        uint256 stockAfter = stockToken.balanceOf(address(this));
        if (stockAfter > stockBefore) {
            stockToken.safeTransfer(msg.sender, stockAfter - stockBefore);
        }

        // 3. Enforce minimum USDC received
        uint256 usdcAfter = USDC.balanceOf(address(this));
        if (usdcAfter <= usdcBefore) revert SlippageExceeded(0, minUsdcOut);
        usdcBurned = usdcAfter - usdcBefore;
        if (usdcBurned < minUsdcOut) revert SlippageExceeded(usdcBurned, minUsdcOut);

        // 4. Cap maxFee strictly below usdcBurned so Circle CCTP V2 never reverts on small sells
        uint256 effectiveMaxFee = maxCctpFee < usdcBurned ? maxCctpFee : (usdcBurned - 1);

        // 5. Approve Circle TokenMessengerV2 and burn with Stellar CctpForwarder hook
        USDC.forceApprove(address(TOKEN_MESSENGER_V2), usdcBurned);
        TOKEN_MESSENGER_V2.depositForBurnWithHook(
            usdcBurned,
            STELLAR_DOMAIN,
            STELLAR_CCTP_FORWARDER,
            address(USDC),
            STELLAR_CCTP_FORWARDER,
            effectiveMaxFee,
            minFinalityThreshold,
            stellarHookData
        );
        USDC.forceApprove(address(TOKEN_MESSENGER_V2), 0);

        emit ReverseStockBurnedToStellar(
            msg.sender, address(stockToken), stockAmount, usdcBurned, effectiveMaxFee, stellarHookData
        );
    }

    /// @dev Validates Circle's Stellar CctpForwarder hookData layout:
    ///      - 32-byte header: bytes 24..27 == 0 (version 0), bytes 28..31 == StrKey length (56 or 69)
    ///      - body: UTF-8 Stellar StrKey starting with 'G' (0x47), 'C' (0x43), or 'M' (0x4D)
    function _validateStellarForwardHook(bytes calldata hook) internal pure {
        uint256 len = hook.length;
        if (len != 88 && len != 101) revert BadStellarHook();

        uint32 version;
        uint32 strLen;
        assembly {
            version := shr(224, calldataload(add(hook.offset, 24)))
            strLen := shr(224, calldataload(add(hook.offset, 28)))
        }
        if (version != 0 || uint256(strLen) + 32 != len) revert BadStellarHook();

        bytes1 prefix = hook[32];
        if (prefix != 0x47 && prefix != 0x43 && prefix != 0x4D) revert BadStellarHook();
    }
}
