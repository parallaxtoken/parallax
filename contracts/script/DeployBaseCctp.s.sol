// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {WrapperRegistry} from "../src/WrapperRegistry.sol";
import {ParallaxCctpReceiver} from "../src/ParallaxCctpReceiver.sol";

/// @title DeployBaseCctp
/// @notice Deploys WrapperRegistry + ParallaxCctpReceiver on Base Mainnet (8453) or Base Sepolia (84532).
///         Allowlists canonical Base routers (LI.FI Diamond + Uniswap SwapRouter02) and supports
///         2-step Ownable2Step handover to a Base Safe multisig.
contract DeployBaseCctp is Script {
    uint256 internal constant BASE_MAINNET_CHAIN_ID = 8453;
    uint256 internal constant BASE_SEPOLIA_CHAIN_ID = 84532;

    // Canonical Circle native USDC addresses
    address internal constant BASE_MAINNET_USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
    address internal constant BASE_SEPOLIA_USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e;

    // Canonical Base Mainnet swap routers
    address internal constant BASE_LIFI_DIAMOND = 0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE;
    address internal constant BASE_UNISWAP_ROUTER02 = 0x2626664c2603336E57B271c5C0b26F421741e481;

    struct BaseDeployResult {
        address usdc;
        WrapperRegistry registry;
        ParallaxCctpReceiver receiver;
    }

    function resolveUsdc() public view returns (address) {
        address envUsdc = vm.envOr("BASE_USDC_ADDRESS", address(0));
        if (envUsdc != address(0)) return envUsdc;
        if (block.chainid == BASE_MAINNET_CHAIN_ID) return BASE_MAINNET_USDC;
        if (block.chainid == BASE_SEPOLIA_CHAIN_ID) return BASE_SEPOLIA_USDC;
        revert("Unsupported chainId: set BASE_USDC_ADDRESS or run on Base Mainnet (8453) / Base Sepolia (84532)");
    }

    function _configureRegistry(WrapperRegistry registry, address owner, address multisig) internal {
        registry.setRouter(BASE_LIFI_DIAMOND, true, keccak256("https://docs.li.fi/smart-contracts/deployments"));
        registry.setRouter(
            BASE_UNISWAP_ROUTER02,
            true,
            keccak256("https://docs.uniswap.org/contracts/v3/reference/deployments/base-deployments")
        );

        address extraRouter = vm.envOr("BASE_EXTRA_ROUTER", address(0));
        if (extraRouter != address(0)) {
            registry.setRouter(extraRouter, true, keccak256("parallax:base:extra-router"));
        }

        if (multisig != address(0) && multisig != owner) {
            registry.transferOwnership(multisig);
        }
    }

    /// @notice Testable helper used by Foundry unit tests (`DeployBaseCctp.t.sol`).
    function deployAll(address owner, address usdcAddr, address ondoOracle, address multisig)
        public
        returns (BaseDeployResult memory res)
    {
        require(owner != address(0), "owner=0");
        require(usdcAddr != address(0), "usdc=0");

        WrapperRegistry registry = new WrapperRegistry(
            owner,
            ondoOracle,
            keccak256("parallax:base:cctp:v1")
        );

        vm.startPrank(owner);
        _configureRegistry(registry, owner, multisig);
        vm.stopPrank();

        ParallaxCctpReceiver receiver = new ParallaxCctpReceiver(IERC20(usdcAddr), registry);
        res = BaseDeployResult({usdc: usdcAddr, registry: registry, receiver: receiver});
    }

    /// @notice Production broadcast entrypoint for Base Sepolia & Base Mainnet.
    function run() external returns (BaseDeployResult memory res) {
        address usdcAddr = resolveUsdc();
        address ondoOracle = vm.envOr("BASE_ONDO_ORACLE", address(0));
        address multisig = vm.envOr("BASE_SAFE_MULTISIG", address(0));

        // Supports both Foundry encrypted keystore (`--account`) and env DEPLOYER_PRIVATE_KEY
        uint256 pk = vm.envOr("DEPLOYER_PRIVATE_KEY", uint256(0));
        address deployer;
        if (pk != 0) {
            deployer = vm.addr(pk);
            vm.startBroadcast(pk);
        } else {
            deployer = msg.sender;
            vm.startBroadcast();
        }

        WrapperRegistry registry = new WrapperRegistry(
            deployer,
            ondoOracle,
            keccak256("parallax:base:cctp:v1")
        );
        _configureRegistry(registry, deployer, multisig);
        ParallaxCctpReceiver receiver = new ParallaxCctpReceiver(IERC20(usdcAddr), registry);

        vm.stopBroadcast();

        res = BaseDeployResult({usdc: usdcAddr, registry: registry, receiver: receiver});

        console2.log("=== Parallax Base CCTP Receiver Deployed ===");
        console2.log("chainId:              ", block.chainid);
        console2.log("deployer:             ", deployer);
        console2.log("USDC:                 ", res.usdc);
        console2.log("WrapperRegistry:      ", address(res.registry));
        console2.log("ParallaxCctpReceiver: ", address(res.receiver));
        if (multisig != address(0) && multisig != deployer) {
            console2.log("pendingOwner (Safe):  ", multisig);
        }
    }
}
