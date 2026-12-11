/* eslint-disable @typescript-eslint/no-require-imports, no-undef -- CJS config plugin Expo */
// §4.3.5: scry://xray/* открывает шторку (OverlayActivity), остальные хосты — MainActivity (expo-router).
// Expo вешает на MainActivity голый <data scheme="scry"/>: он совпал бы с xray и дал бы системный выбор из двух Activity.
const { withAndroidManifest } = require('expo/config-plugins')

const HOSTS = ['incident', 'drill', 'receipt', 'sign', 'exit']

const isScry = (d) => d.$['android:scheme'] === 'scry'
const filterOf = () => ({
  action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
  category: ['DEFAULT', 'BROWSABLE'].map((n) => ({ $: { 'android:name': `android.intent.category.${n}` } })),
  data: HOSTS.map((h) => ({ $: { 'android:scheme': 'scry', 'android:host': h } })),
})

// Идемпотентно: убираем scry-data из фильтров (там остаётся exp+scry без хостов — схемы × хосты иначе перемножились бы
// и сломали exp+scry://expo-development-client), затем один отдельный фильтр scry × HOSTS.
module.exports = (config) =>
  withAndroidManifest(config, (c) => {
    const main = c.modResults.manifest.application?.[0].activity?.find((a) => a.$['android:name'] === '.MainActivity')
    if (!main) return c
    main['intent-filter'] = (main['intent-filter'] ?? [])
      .map((f) => ({ ...f, data: f.data?.filter((d) => !isScry(d)) }))
      .filter((f) => !f.data || f.data.length > 0)
    main['intent-filter'].push(filterOf())
    return c
  })
