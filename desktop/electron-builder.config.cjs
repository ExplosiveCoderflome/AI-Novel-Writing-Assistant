const path = require("node:path");

function firstNonEmpty(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  return "";
}

const releaseChannel = firstNonEmpty(process.env.AI_NOVEL_RELEASE_CHANNEL, "beta").toLowerCase();
const isBetaRelease = releaseChannel === "beta";
const githubOwner = firstNonEmpty(process.env.AI_NOVEL_GITHUB_OWNER, "ExplosiveCoderflome");
const githubRepo = firstNonEmpty(process.env.AI_NOVEL_GITHUB_REPO, "AI-Novel-Writing-Assistant");
const windowsSigningLink = firstNonEmpty(
  process.env.CSC_LINK,
  process.env.WIN_CSC_LINK,
  process.env.AI_NOVEL_WINDOWS_CSC_LINK,
  process.env.AI_NOVEL_WINDOWS_CSC_FILE,
);
const macSigningLink = firstNonEmpty(
  process.env.CSC_LINK,
  process.env.MAC_CSC_LINK,
  process.env.AI_NOVEL_MAC_CSC_LINK,
);
const allowUnsignedRelease =
  firstNonEmpty(
    process.env.AI_NOVEL_ALLOW_UNSIGNED_RELEASE,
    process.env.AI_NOVEL_ALLOW_UNSIGNED_WINDOWS_RELEASE,
  ).toLowerCase() === "true";
const hasWindowsSigningMaterial = Boolean(windowsSigningLink);
const hasMacSigningMaterial = Boolean(macSigningLink);
const builderIconPath = path.join("builder", "app-icon.ico");
const isWindowsTarget = process.argv.includes("--win") || (process.platform === "win32" && !process.argv.includes("--mac") && !process.argv.includes("--linux"));

if (isWindowsTarget && !isBetaRelease && !hasWindowsSigningMaterial && !allowUnsignedRelease) {
  throw new Error(
    "Public Windows desktop releases require signing material. Provide CSC_LINK/WIN_CSC_LINK, or explicitly opt in to an unsigned release.",
  );
}

// Installer / DMG / AppImage basenames must match GitHub Release + latest*.yml urls.
// Do not use ${productName} here: spaces become disk names that diverge from hyphenated update metadata.
const artifactBasename = "Biz-Novel-Studio";

module.exports = {
  appId: "com.ai-novel.desktop",
  productName: "Biz Novel Studio",
  directories: {
    app: "build/app",
    output: "build/dist",
    buildResources: "builder",
  },
  files: [
    "dist/**/*",
    "package.json",
    "node_modules/.prisma/**/*",
  ],
  extraResources: [
    { from: "builder/app-icon.icns", to: "icons/app-icon.icns" },
    { from: "builder/app-icon.png", to: "icons/app-icon.png" },
    {
      from: "builder/app-icon.ico",
      to: "icons/app-icon.ico",
    },
    {
      from: "build/resources/app-update.yml",
      to: "app-update.yml",
    },
    {
      from: "build/resources/diagnostics-config.json",
      to: "diagnostics-config.json",
    },
    {
      from: "build/resources/client",
      to: "client",
      filter: ["**/*"],
    },
  ],
  asar: true,
  asarUnpack: [
    "node_modules/**/*.node",
  ],
  npmRebuild: false,
  beforePack: "./scripts/packaging/rebuild-native.cjs",
  afterPack: "./scripts/packaging/verify-native-runtime.cjs",
  extraMetadata: {
    main: "dist/main.js",
  },
  publish: [
    {
      provider: "github",
      owner: githubOwner,
      repo: githubRepo,
      releaseType: isBetaRelease ? "prerelease" : "release",
    },
  ],
  electronUpdaterCompatibility: ">=2.16",
  generateUpdatesFilesForAllChannels: false,
  win: {
    extraResources: [{ from: "build/resources/repair.html", to: "repair.html" }],
    icon: builderIconPath,
    // Keep EXE resource editing enabled for unsigned builds so Windows uses the app icon and metadata.
    signAndEditExecutable: true,
    target: [
      {
        target: "nsis",
        arch: ["x64"],
      },
      {
        target: "portable",
        arch: ["x64"],
      },
    ],
  },
  mac: {
    icon: "builder/app-icon.icns",
    // Without an Apple Developer ID certificate, explicitly ad-hoc sign ("-") so both x64 and arm64
    // bundles receive a complete Contents/_CodeSignature seal instead of linker-only signatures.
    identity: hasMacSigningMaterial ? undefined : "-",
    hardenedRuntime: hasMacSigningMaterial,
    timestamp: hasMacSigningMaterial ? undefined : "none",
    notarize: false,
    target: [{ target: "dmg", arch: ["x64", "arm64"] }],
    artifactName: `${artifactBasename}-\${version}-mac-\${arch}.\${ext}`,
    category: "public.app-category.productivity",
  },
  linux: {
    executableName: "biz-novel-studio",
    icon: "builder/app-icon.png",
    target: [{ target: "AppImage", arch: ["x64"] }],
    // The ELF loader follows Sharp's RPATH on disk, not inside app.asar.
    asarUnpack: ["**/node_modules/@img/sharp-libvips-linux-*/lib/**"],
    artifactName: `${artifactBasename}-\${version}-linux-\${arch}.\${ext}`,
    category: "Office",
  },
  nsis: {
    include: "builder/repair.nsh",
    artifactName: `${artifactBasename}-\${version}-setup-\${arch}.\${ext}`,
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    allowElevation: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    deleteAppDataOnUninstall: false,
    runAfterFinish: true,
    installerIcon: builderIconPath,
    uninstallerIcon: builderIconPath,
    installerHeaderIcon: builderIconPath,
  },
  portable: {
    artifactName: `${artifactBasename}-\${version}-portable-\${arch}.\${ext}`,
  },
};
