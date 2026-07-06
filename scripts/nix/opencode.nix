# Nix derivation for opencode (Phase 7)
#
# 依据:
#   - ADR-022 Option 3: Bun compile standalone 二进制
#   - T2.12 §5.1: nix/opencode.nix 模板
#   - T2.12 §5.4: 跨平台二进制构建 (Bun.build compile 在原生 runner 产出, Nix 仅重新打包)
#
# 用法:
#   nix build .#packages.<system>.opencode
#   nix run .#opencode -- --version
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
  pname = "opencode";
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
    substituteInPlace packages/opencode/script/build.ts \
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
    OPENCODE_DISABLE_MODELS_FETCH = true;
    OPENCODE_VERSION = finalAttrs.version;
    OPENCODE_CHANNEL = "prod";
  };

  buildPhase = ''
    runHook preBuild

    cd ./packages/opencode
    # --single: 仅当前平台原生二进制 (Nix 不做 cross-compile, 由原生 runner 产出)
    # --skip-install: node_modules 已由 node_modules.nix 提供
    bun --bun ./script/build.ts --single --skip-install
    bun --bun ./script/schema.ts schema.json

    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall

    install -Dm755 dist/opencode-*/bin/opencode $out/bin/opencode
    install -Dm644 schema.json $out/share/opencode/schema.json

    # 注入 ripgrep 到 PATH (opencode 运行时依赖 ripgrep 做文件搜索)
    # macOS 额外需要 sysctl (Bun 检测 Rosetta2)
    wrapProgram $out/bin/opencode \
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
    installShellCompletion --cmd opencode \
      --bash <($out/bin/opencode completion) \
      --zsh <(SHELL=/bin/zsh $out/bin/opencode completion)
  '';

  # 构建期自检: opencode --version
  nativeInstallCheckInputs = [
    versionCheckHook
    writableTmpDirAsHomeHook
  ];
  doInstallCheck = true;
  versionCheckKeepEnvironment = [ "HOME" "OPENCODE_DISABLE_MODELS_FETCH" ];
  versionCheckProgramArg = "--version";

  passthru = {
    jsonschema = "${placeholder "out"}/share/opencode/schema.json";
    env = finalAttrs.env;
  };

  meta = {
    description = "AI coding agent built for the terminal";
    homepage = "https://github.com/codepilot/cli";
    license = lib.licenses.mit;
    mainProgram = "opencode";
    inherit (node_modules.meta) platforms;
  };
})
