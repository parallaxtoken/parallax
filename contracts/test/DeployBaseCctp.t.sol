// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {DeployBaseCctp} from "../script/DeployBaseCctp.s.sol";

contract DeployBaseCctpTest is Test {
    DeployBaseCctp script;

    function setUp() public {
        script = new DeployBaseCctp();
    }

    function test_deployBaseMainnetWiresUsdcRoutersAndMultisig() public {
        vm.chainId(8453);
        address usdc = script.resolveUsdc();
        assertEq(usdc, 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913);

        address safe = address(0x5AFE);
        DeployBaseCctp.BaseDeployResult memory res = script.deployAll(address(this), usdc, address(0), safe);

        assertEq(address(res.receiver.USDC()), usdc);
        assertEq(address(res.receiver.registry()), address(res.registry));
        assertTrue(res.registry.isRouter(0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE)); // LI.FI Diamond
        assertTrue(res.registry.isRouter(0x2626664c2603336E57B271c5C0b26F421741e481)); // Uniswap SwapRouter02
        assertEq(res.registry.owner(), address(this));
        assertEq(res.registry.pendingOwner(), safe);

        // 2-step Ownable2Step acceptance
        vm.prank(safe);
        res.registry.acceptOwnership();
        assertEq(res.registry.owner(), safe);
    }

    function test_resolveBaseSepoliaUsdc() public {
        vm.chainId(84532);
        assertEq(script.resolveUsdc(), 0x036CbD53842c5426634e7929541eC2318f3dCF7e);
    }
}
