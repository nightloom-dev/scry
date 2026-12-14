// Architecture boundaries (ADR-0003). Rule names are the `check: depcruise:<name>` entries in INVARIANTS.md.
// A new rule needs an ADR and a line in INVARIANTS.md.
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-cross-app',
      comment: 'apps/mobile and apps/server do not import each other, programs/ or tools/; share code only through @scry/shared',
      severity: 'error',
      from: { path: '^apps/(mobile|server)/' },
      to: { path: '^(apps/|programs/|tools/)', pathNot: '^apps/$1/' },
    },
    {
      name: 'shared-is-leaf',
      comment: '@scry/shared does not depend on apps, programs or tools',
      severity: 'error',
      from: { path: '^packages/shared/' },
      to: { path: '^(apps|tools|programs)/' },
    },
    {
      name: 'no-circular',
      comment: 'No import cycles; type-only cycles (import type) are ignored because they do not exist at runtime',
      severity: 'error',
      from: {},
      to: { circular: true, viaOnly: { dependencyTypesNot: ['type-only'] } },
    },
    {
      name: 'no-test-imports-in-src',
      comment: 'Production code does not import tests or e2e',
      severity: 'error',
      from: { path: '^(apps|packages|tools)/', pathNot: '\\.test\\.tsx?$' },
      to: { path: '(\\.test\\.tsx?$|^e2e/)' },
    },
    {
      name: 'wallet-errors-only-in-wallet',
      comment: 'ADR-0014: the wallet error classifier is used only inside features/wallet; other code shows signing results through SignErrorText',
      severity: 'error',
      from: { path: '^apps/mobile/src/', pathNot: ['^apps/mobile/src/features/wallet/', '\\.test\\.tsx?$'] },
      to: { path: '^apps/mobile/src/features/wallet/util/wallet-error\\.ts$' },
    },
    {
      name: 'wallet-sdk-only-in-wallet',
      comment: 'ADR-0012/ADR-0014: the wallet SDKs (Seeker Connect, wallet-ui) are imported only from features/wallet, core and cluster',
      severity: 'error',
      from: { path: '^apps/mobile/src/', pathNot: ['^apps/mobile/src/features/(wallet|core|cluster)/', '\\.test\\.tsx?$'] },
      to: { path: 'node_modules/(@solana-mobile/seeker-connect-react-native|@wallet-ui/react-native-kit)/' },
    },
    {
      name: 'not-to-unresolvable',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(/android/|/ios/|/\\.expo/|/target/)' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.depcruise.json' },
    enhancedResolveOptions: { exportsFields: ['exports'], conditionNames: ['import', 'require', 'node', 'default', 'react-native'] },
  },
};
