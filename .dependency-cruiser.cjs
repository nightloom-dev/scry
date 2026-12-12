// Архитектурные границы (ADR-0003). Имена правил — это check: depcruise:<имя> в INVARIANTS.md.
// Новое правило = ADR + строка в INVARIANTS.md.
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-cross-app',
      comment: 'apps/mobile и apps/server не импортируют друг друга, programs/ и tools/: только через @scry/shared',
      severity: 'error',
      from: { path: '^apps/(mobile|server)/' },
      to: { path: '^(apps/|programs/|tools/)', pathNot: '^apps/$1/' },
    },
    {
      name: 'shared-is-leaf',
      comment: '@scry/shared не зависит от приложений, программ и утилит',
      severity: 'error',
      from: { path: '^packages/shared/' },
      to: { path: '^(apps|tools|programs)/' },
    },
    {
      name: 'no-circular',
      comment: 'Циклы по типам (import type) не считаются: в рантайме их нет',
      severity: 'error',
      from: {},
      to: { circular: true, viaOnly: { dependencyTypesNot: ['type-only'] } },
    },
    {
      name: 'no-test-imports-in-src',
      comment: 'Прод-код не импортирует тесты и e2e',
      severity: 'error',
      from: { path: '^(apps|packages|tools)/', pathNot: '\\.test\\.tsx?$' },
      to: { path: '(\\.test\\.tsx?$|^e2e/)' },
    },
    {
      name: 'wallet-errors-only-in-wallet',
      comment: 'ADR-0014: классификатор ошибок кошелька — только внутри features/wallet; итог подписи — SignErrorText',
      severity: 'error',
      from: { path: '^apps/mobile/src/', pathNot: ['^apps/mobile/src/features/wallet/', '\\.test\\.tsx?$'] },
      to: { path: '^apps/mobile/src/features/wallet/util/wallet-error\\.ts$' },
    },
    {
      name: 'wallet-sdk-only-in-wallet',
      comment: 'ADR-0012/ADR-0014: SDK кошелька (Seeker Connect, wallet-ui) — только из features/wallet, core, cluster',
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
