// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ParallaxCctpReceiver} from "../src/ParallaxCctpReceiver.sol";
import {ParallaxCctpHookReceiver, IMessageTransmitterV2} from "../src/ParallaxCctpHookReceiver.sol";
import {IWrapperRegistry} from "../src/interfaces/IWrapperRegistry.sol";
import {MockToken, MockRegistry, MockSwapRouter} from "./ParallaxCctpReceiver.t.sol";

contract MockMessageTransmitterV2 is IMessageTransmitterV2 {
    MockToken public immutable usdc;
    mapping(bytes32 => bool) public usedNonces;
    uint256 public mintAmountNext;

    constructor(MockToken usdc_) {
        usdc = usdc_;
    }

    function setNextMintAmount(uint256 amt) external {
        mintAmountNext = amt;
    }

    function receiveMessage(bytes calldata message, bytes calldata attestation) external returns (bool) {
        require(attestation.length > 0, "empty attestation");
        bytes32 nonce = bytes32(message[12:44]);
        require(!usedNonces[nonce], "nonce already used");
        usedNonces[nonce] = true;
        usdc.mint(msg.sender, mintAmountNext);
        return true;
    }
}

contract ParallaxCctpHookReceiverTest is Test {
    MockToken usdc;
    MockToken nvdaC;
    MockRegistry registry;
    MockSwapRouter router;
    MockMessageTransmitterV2 transmitter;
    ParallaxCctpReceiver escrow;
    ParallaxCctpHookReceiver hookReceiver;

    address owner = address(0xA11CE);
    address solver = address(0x5017E);
    bytes32 constant NVDA = keccak256("NVDA");
    uint32 constant STELLAR_DOMAIN = 27;
    bytes32 constant STELLAR_ENTRY = bytes32(uint256(0xC8157A));

    function setUp() public {
        usdc = new MockToken("USD Coin", "USDC", 6);
        nvdaC = new MockToken("NVDAc", "NVDAc", 18);
        registry = new MockRegistry();
        router = new MockSwapRouter(usdc, nvdaC, 2e18); // 2 NVDAc per 100 USDC
        transmitter = new MockMessageTransmitterV2(usdc);
        escrow = new ParallaxCctpReceiver(IERC20(address(usdc)), IWrapperRegistry(address(registry)));
        hookReceiver = new ParallaxCctpHookReceiver(
            IMessageTransmitterV2(address(transmitter)),
            IERC20(address(usdc)),
            escrow,
            STELLAR_DOMAIN,
            STELLAR_ENTRY
        );

        registry.addWrapper(NVDA, address(nvdaC), IWrapperRegistry.Issuer.BSTOCKS, 1e18);
        registry.setRouter(address(router), true);
        nvdaC.mint(address(router), 1_000e18);
    }

    function _encodeCctpMessage(
        uint32 srcDomain,
        bytes32 nonce,
        bytes32 srcContract,
        ParallaxCctpHookReceiver.HookIntent memory intent
    ) internal pure returns (bytes memory) {
        // 148-byte CCTP V2 header
        bytes memory header = abi.encodePacked(
            uint32(1),          // version
            srcDomain,          // [4..8) sourceDomain
            uint32(6),          // [8..12) destinationDomain (Base)
            nonce,              // [12..44) nonce
            bytes32(uint256(1)),// [44..76) sender
            bytes32(uint256(2)),// [76..108) recipient
            bytes32(0),         // [108..140) destinationCaller
            uint32(1000),       // [140..144) minFinalityThreshold
            uint32(2000)        // [144..148) finalityThresholdExecuted
        );
        // 228-byte BurnMessageV2 prefix
        bytes memory burnPrefix = abi.encodePacked(
            uint32(1),          // version
            bytes32(uint256(3)),// burnToken
            bytes32(uint256(4)),// mintRecipient
            uint256(100e6),     // amount
            srcContract,        // [100..132) messageSender
            uint256(100_000),   // maxFee
            uint256(50_000),    // feeExecuted
            uint256(0)          // expirationBlock
        );
        bytes memory hookData = abi.encode(intent);
        return bytes.concat(header, burnPrefix, hookData);
    }

    function test_receiveAndFill_permissionlessAtomicStockDelivery() public {
        ParallaxCctpHookReceiver.HookIntent memory intent = ParallaxCctpHookReceiver.HookIntent({
            owner: owner,
            tickerId: NVDA,
            minSharesWad: 1.95e18,
            deadline: uint64(block.timestamp + 1 hours),
            wrapperMask: 1
        });
        bytes memory msgBytes = _encodeCctpMessage(STELLAR_DOMAIN, keccak256("n1"), STELLAR_ENTRY, intent);
        transmitter.setNextMintAmount(100e6);

        bytes memory routeData = abi.encodeWithSelector(MockSwapRouter.swap.selector, owner, 100e6);

        vm.prank(solver);
        (, uint256 shares) = hookReceiver.receiveAndFill(msgBytes, hex"deadbeef", 0, address(router), routeData);

        assertEq(shares, 2e18);
        assertEq(nvdaC.balanceOf(owner), 2e18);
        assertEq(usdc.balanceOf(address(hookReceiver)), 0);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function test_receiveAndFill_revertsWhenShareFloorBreached() public {
        ParallaxCctpHookReceiver.HookIntent memory intent = ParallaxCctpHookReceiver.HookIntent({
            owner: owner,
            tickerId: NVDA,
            minSharesWad: 2.5e18, // higher than router's 2e18 output
            deadline: uint64(block.timestamp + 1 hours),
            wrapperMask: 1
        });
        bytes memory msgBytes = _encodeCctpMessage(STELLAR_DOMAIN, keccak256("n2"), STELLAR_ENTRY, intent);
        transmitter.setNextMintAmount(100e6);

        bytes memory routeData = abi.encodeWithSelector(MockSwapRouter.swap.selector, owner, 100e6);

        vm.prank(solver);
        vm.expectRevert(abi.encodeWithSelector(ParallaxCctpReceiver.ShareFloorNotMet.selector, 2e18, 2.5e18));
        hookReceiver.receiveAndFill(msgBytes, hex"deadbeef", 0, address(router), routeData);
    }

    function test_receiveAndRegisterIntent_thenOwnerSelfCustodialRefundAfterDeadline() public {
        uint64 deadline = uint64(block.timestamp + 30 minutes);
        ParallaxCctpHookReceiver.HookIntent memory intent = ParallaxCctpHookReceiver.HookIntent({
            owner: owner,
            tickerId: NVDA,
            minSharesWad: 2e18,
            deadline: deadline,
            wrapperMask: 1
        });
        bytes memory msgBytes = _encodeCctpMessage(STELLAR_DOMAIN, keccak256("n3"), STELLAR_ENTRY, intent);
        transmitter.setNextMintAmount(100e6);

        vm.prank(solver);
        (bytes32 tid, bool escrowed) = hookReceiver.receiveAndRegisterIntent(msgBytes, hex"deadbeef");
        assertTrue(escrowed);
        assertEq(usdc.balanceOf(address(escrow)), 100e6);

        vm.warp(deadline + 1);
        vm.prank(owner);
        escrow.claimRefund(tid);

        assertEq(usdc.balanceOf(owner), 100e6);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function test_expiredIntentDirectRefundsUsdcImmediatelyToOwner() public {
        ParallaxCctpHookReceiver.HookIntent memory intent = ParallaxCctpHookReceiver.HookIntent({
            owner: owner,
            tickerId: NVDA,
            minSharesWad: 2e18,
            deadline: uint64(block.timestamp - 1),
            wrapperMask: 1
        });
        bytes memory msgBytes = _encodeCctpMessage(STELLAR_DOMAIN, keccak256("n4"), STELLAR_ENTRY, intent);
        transmitter.setNextMintAmount(50e6);

        vm.prank(solver);
        (, bool escrowed) = hookReceiver.receiveAndRegisterIntent(msgBytes, hex"deadbeef");

        assertFalse(escrowed);
        assertEq(usdc.balanceOf(owner), 50e6);
        assertEq(usdc.balanceOf(address(hookReceiver)), 0);
    }

    function test_rejectsWrongSourceDomainOrContract() public {
        ParallaxCctpHookReceiver.HookIntent memory intent = ParallaxCctpHookReceiver.HookIntent({
            owner: owner,
            tickerId: NVDA,
            minSharesWad: 1e18,
            deadline: uint64(block.timestamp + 1 hours),
            wrapperMask: 1
        });
        bytes memory badDomain = _encodeCctpMessage(5, keccak256("n5"), STELLAR_ENTRY, intent);
        transmitter.setNextMintAmount(50e6);

        vm.expectRevert(abi.encodeWithSelector(ParallaxCctpHookReceiver.BadSourceDomain.selector, 5, STELLAR_DOMAIN));
        hookReceiver.receiveAndRegisterIntent(badDomain, hex"deadbeef");

        bytes32 wrongSender = bytes32(uint256(0xBAD));
        bytes memory badSender = _encodeCctpMessage(STELLAR_DOMAIN, keccak256("n6"), wrongSender, intent);
        vm.expectRevert(
            abi.encodeWithSelector(ParallaxCctpHookReceiver.BadSourceContract.selector, wrongSender, STELLAR_ENTRY)
        );
        hookReceiver.receiveAndRegisterIntent(badSender, hex"deadbeef");
    }
}
