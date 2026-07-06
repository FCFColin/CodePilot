# Nix derivation for codepilot (Phase 7)
#
# 依据:
#   - ADR-022 Option 3: Bun compile standalone 二进制
#   - T2.12 §5.1: nix/codepilot.nix 模板
#   - T2.12 §5.4: 跨平台二进制构建 (Bun.build compile 在原生 runner 产出, Nix 仅重新打包)
#
# 用法:
#   nix build .#packages.<system>.codepilot
#   nix run .#codepilot -- --version
#
# 支持平台 (4):
#   - x86_64-linux
#   - aarch64-linux
#   - x86_64-darwin
#   - aarch64-darwin
#
# node_modules hash 由 scripts/nix/compute-hashes.ts 计算, 存于 nix/hashes.json

{
  lib,
  stdenvNoCC,
  callPackage,
  bun,
  nodejs,
  sysctl,
  makeBinaryWrapper,
  ripgrep,
  installShellFiles,
  versionCheckHook,
  writableTmpDirAsHomeHook,
  # node_modules 预构建产物 (Fixed Output Derivation, hash 来自 hashes.json)
  node_modules ? callPackage ./node-modules.nix { },
}:

stdenvNoCC.mkDerivation (finalAttrs: {
  pname = "codepilot";
  inherit (node_modules) version src;
  inherit node_modules;

  nativeBuildInputs = [
    bun
    nodejs # patchShebangs node_modules
    installShellFiles
    makeBinaryWrapper
    writableTmpDirAsHomeHook
  ];

  # 放宽 Bun 版本校验为警告 (避免 Nix 环境 Bun 版本与 packageManager 字段不一致导致构建失败)
  postPatch = ''
    substituteInPlace packages/codepilot/script/build.ts \
      --replace-fail 'throw new Error(`This script requires bun@''${expectedBunVersionRange}' \
                     'console.warn(`Warning: This script requires bun@''${expectedBunVersionRange}'
  '';

  configurePhase = ''
    runHook preConfigure

    cp -R ${finalAttrs.node_modules}/. .
    patchShebangs node_modules
    patchShebangs packages/*/node_modules

    runHook postConfigure
  '';

  env = {
    CODEPILOT_DISABLE_MODELS_FETCH = true;
    CODEPILOT_VERSION = finalAttrs.version;
    CODEPILOT_CHANNEL = "prod";
  };

  buildPhase = ''
    runHook preBuild

    cd ./packages/codepilot
    # --single: 仅当前平台原生二进制 (Nix 不做 cross-compile, 由原生 runner 产出)
    # --skip-install: node_modules 已由 node_modules.nix 提供
    bun --bun ./script/build.ts --single --skip-install
    bun --bun ./script/schema.ts schema.json

    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall

    install -Dm755 dist/codepilot-*/bin/codepilot $out/bin/codepilot
    install -Dm644 schema.json $out/share/codepilot/schema.json

    # 注入 ripgrep 到 PATH (codepilot 运行时依赖 ripgrep 做文件搜索)
    # macOS 额外需要 sysctl (Bun 检测 Rosetta2)
    wrapProgram $out/bin/codepilot \
      --prefix PATH : ${
        lib.makeBinPath (
          [ ripgrep ]
          ++ lib.optional stdenvNoCC.hostPlatform.isDarwin sysctl
        )
      }

    runHook postInstall
  '';

  # 自动生成 bash/zsh shell completion
  postInstall = lib.optionalString (stdenvNoCC.buildPlatform.canExecute stdenvNoCC.hostPlatform) ''
    installShellCompletion --cmd codepilot \
      --bash <($out/bin/codepilot completion) \
      --zsh <(SHELL=/bin/zsh $out/bin/codepilot completion)
  '';

  # 构建期自检: codepilot --version
  nativeInstallCheckInputs = [
    versionCheckHook
    writableTmpDirAsHomeHook
  ];
  doInstallCheck = true;
  versionCheckKeepEnvironment = [ "HOME" "CODEPILOT_DISABLE_MODELS_FETCH" ];
  versionCheckProgramArg = "--version";

  passthru = {
    jsonschema = "${placeholder "out"}/share/codepilot/schema.json";
    env = finalAttrs.env;
  };

  meta = {
    description = "AI coding agent built for the terminal";
    homepage = "https://github.com/codepilot/cli";
    license = lib.licenses.mit;
    mainProgram = "codepilot";
    inherit (node_modules.meta) platforms;
  };
})
