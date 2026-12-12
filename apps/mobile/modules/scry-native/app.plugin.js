/* eslint-disable @typescript-eslint/no-require-imports, no-undef -- CJS config plugin Expo */
// Плагин должен стоять в app.json plugins РАНЬШЕ expo-dev-client (моды идут в обратном порядке; иначе exp+scry попадёт в фильтр с хостами).
// §4.3.5: scry://xray/* открывает шторку (OverlayActivity), остальные хосты — MainActivity (expo-router).
// Expo вешает на MainActivity голый <data scheme="scry"/>: он совпал бы с xray и дал бы системный выбор из двух Activity.
const fs = require('fs')
const path = require('path')
const { withAndroidManifest } = require('expo/config-plugins')

const HOSTS = ['incident', 'drill', 'receipt', 'sign', 'exit', 'design', 'sandbox']

const isScry = (d) => d?.$?.['android:scheme'] === 'scry'
const filterOf = () => ({
  action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
  category: ['DEFAULT', 'BROWSABLE'].map((n) => ({ $: { 'android:name': `android.intent.category.${n}` } })),
  data: HOSTS.map((h) => ({ $: { 'android:scheme': 'scry', 'android:host': h } })),
})

// Идемпотентно: убираем scry-data из фильтров (там остаётся exp+scry без хостов — схемы × хосты иначе перемножились бы
// и сломали exp+scry://expo-development-client), затем один отдельный фильтр scry × HOSTS.
const withIntentFilters = (config) =>
  withAndroidManifest(config, (c) => {
    const main = c.modResults.manifest.application?.[0].activity?.find((a) => a.$['android:name'] === '.MainActivity')
    if (!main) return c
    const filters = main['intent-filter'] ?? []
    for (const f of filters) if (f.data?.some(isScry)) f.data = f.data.filter((d) => !isScry(d))
    main['intent-filter'] = [...filters.filter((f) => !f.data || f.data.length > 0), filterOf()]
    return c
  })

// FCM (§4.10, A-18): google-services.json даёт человек (в git нет). Файла нет — googleServicesFile не задаём, FCM выключен.
// Остальное (classpath, apply plugin, копия json) делает встроенный мод Expo android.googleServicesFile.
const withGoogleServices = (config) =>
  fs.existsSync(path.join(__dirname, '../../google-services.json'))
    ? { ...config, android: { ...config.android, googleServicesFile: './google-services.json' } }
    : config

module.exports = (config) => withGoogleServices(withIntentFilters(config))
