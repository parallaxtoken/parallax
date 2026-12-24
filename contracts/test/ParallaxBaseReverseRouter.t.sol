// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ParallaxBaseReverseRouter, ITokenMessengerV2} from "../src/ParallaxBaseReverseRouter.sol";

contract MockToken is ERC20 {
    uint8 private immutable _dec;

    constructor(string memory n, string memory s, uint8 d) ERC20(n, s) {
        _dec = d;
    }

    function decimals() public view override returns (uint8) {
        return _dec;
    }

    function mint(address to, uint256 amt) external {
        _mint(to, amt);
    }
}

contract MockKyberRouter {
    IERC20 public immutable stock;
    MockToken public immutable usdc;
    uint256 public usdcToReturn;

    constructor(IERC20 stock_, MockToken usdc_) {
        stock = stock_;
        usdc = usdc_;
    }

    function setUsdcOut(uint256 amt) external {
        usdcToReturn = amt;
    }

    function swap(uint256 stockIn) external {
        stock.transferFrom(msg.sender, address(this), stockIn);
        usdc.mint(msg.sender, usdcToReturn);
    }
}

contract MockTokenMessengerV2 is ITokenMessengerV2 {
    uint256 public lastAmount;
    uint32 public lastDomain;
    bytes32 public lastMintRecipient;
    bytes32 public lastDestinationCaller;
    uint256 public lastMaxFee;
    bytes public lastHookData;

    function depositForBurnWithHook(
        uint256 amount,
        uint32 destinationDomain,
        bytes32 mintRecipient,
        address burnToken,
        bytes32 destinationCaller,
        uint256 maxFee,
        uint32,
        bytes calldata hookData
    ) external override {
        IERC20(burnToken).transferFrom(msg.sender, address(this), amount);
        lastAmount = amount;
        lastDomain = destinationDomain;
        lastMintRecipient = mintRecipient;
        lastDestinationCaller = destinationCaller;
        lastMaxFee = maxFee;
        lastHookData = hookData;
    }
}

contract ParallaxBaseReverseRouterTest is Test {
    bytes32 internal constant STELLAR_FWD =
        0x72bd20ff2f8281801bb05b7c29179026933256fabafeb13e94efd8ddbcfcf291;

    MockToken internal nvdac;
    MockToken internal usdc;
    MockKyberRouter internal kyber;
    MockTokenMessengerV2 internal messenger;
    ParallaxBaseReverseRouter internal router;

    address internal seller = address(0xBEEF);
    address internal attacker = address(0xBAD);

    function setUp() public {
        nvdac = new MockToken("NVIDIA Base", "NVDAc", 8);
        usdc = new MockToken("USD Coin", "USDC", 6);
        kyber = new MockKyberRouter(nvdac, usdc);
        messenger = new MockTokenMessengerV2();
        router = new ParallaxBaseReverseRouter(usdc, messenger, address(kyber), STELLAR_FWD);

        nvdac.mint(seller, 1_312_434); // 0.01312434 NVDAc
        kyber.setUsdcOut(1_850_000); // 1.85 USDC
    }

    function _stellarHook(string memory gAddr) internal pure returns (bytes memory) {
        bytes memory body = bytes(gAddr);
        bytes memory header = new bytes(32);
        header[31] = bytes1(uint8(body.length));
        return bytes.concat(header, body);
    }

    function test_oneClickSellSwapsAndBurnsAtomicallyWithZeroCustody() public {
        bytes memory hook = _stellarHook("GAUHMVC66PDC2XMHLRE6PSKU3MDUIE3CO67EQUFL7WYSILJ3GZSPOIKH");
        bytes memory swapData = abi.encodeCall(MockKyberRouter.swap, (1_312_434));

        vm.startPrank(seller);
        nvdac.approve(address(router), 1_312_434);
        uint256 burned = router.sellStockToStellar(
            nvdac, 1_312_434, swapData, 1_800_000, 4_625, 1000, hook
        );
        vm.stopPrank();

        assertEq(burned, 1_850_000);
        assertEq(router.SWAP_ROUTER(), address(kyber));
        assertEq(messenger.lastAmount(), 1_850_000);
        assertEq(messenger.lastDomain(), 27);
        assertEq(messenger.lastMintRecipient(), STELLAR_FWD);
        assertEq(messenger.lastDestinationCaller(), STELLAR_FWD);
        assertEq(messenger.lastMaxFee(), 4_625);
        assertEq(keccak256(messenger.lastHookData()), keccak256(hook));

        // Zero residual custody left in router
        assertEq(nvdac.balanceOf(address(router)), 0);
        assertEq(usdc.balanceOf(address(router)), 0);
        assertEq(nvdac.balanceOf(seller), 0);
    }

    function test_revertsOnSlippageExceeded() public {
        bytes memory hook = _stellarHook("GAUHMVC66PDC2XMHLRE6PSKU3MDUIE3CO67EQUFL7WYSILJ3GZSPOIKH");
        bytes memory swapData = abi.encodeCall(MockKyberRouter.swap, (1_312_434));

        vm.startPrank(seller);
        nvdac.approve(address(router), 1_312_434);
        vm.expectRevert(
            abi.encodeWithSelector(ParallaxBaseReverseRouter.SlippageExceeded.selector, 1_850_000, 2_000_000)
        );
        router.sellStockToStellar(
            nvdac, 1_312_434, swapData, 2_000_000, 4_625, 1000, hook
        );
        vm.stopPrank();
    }

    function test_revertsOnMalformedStellarHook() public {
        bytes memory badHook = hex"1234";
        bytes memory swapData = abi.encodeCall(MockKyberRouter.swap, (1_312_434));

        vm.startPrank(seller);
        nvdac.approve(address(router), 1_312_434);
        vm.expectRevert(ParallaxBaseReverseRouter.BadStellarHook.selector);
        router.sellStockToStellar(
            nvdac, 1_312_434, swapData, 1_800_000, 4_625, 1000, badHook
        );
        vm.stopPrank();
    }

    function test_attackerCannotUsePinnedRouterToDrainVictimApproval() public {
        // Even if victim pre-approved router, attacker cannot pass nvdac as swap target (removed!)
        // Calling with ERC20.transferFrom calldata hits pinned SWAP_ROUTER, which reverts.
        vm.prank(seller);
        nvdac.approve(address(router), type(uint256).max);

        MockToken fakeToken = new MockToken("Fake", "FAKE", 18);
        fakeToken.mint(attacker, 1000);

        bytes memory hook = _stellarHook("GAUHMVC66PDC2XMHLRE6PSKU3MDUIE3CO67EQUFL7WYSILJ3GZSPOIKH");
        bytes memory drainData = abi.encodeCall(IERC20.transferFrom, (seller, attacker, 1_312_434));

        vm.startPrank(attacker);
        fakeToken.approve(address(router), 1000);
        vm.expectRevert(ParallaxBaseReverseRouter.SwapFailed.selector);
        router.sellStockToStellar(fakeToken, 1000, drainData, 1, 1, 1000, hook);
        vm.stopPrank();

        assertEq(nvdac.balanceOf(seller), 1_312_434);
        assertEq(nvdac.balanceOf(attacker), 0);
    }
}
