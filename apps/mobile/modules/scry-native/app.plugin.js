/* eslint-disable @typescript-eslint/no-require-imports, no-undef -- CJS config plugin Expo */
// §4.3.5: scry://xray/* открывает шторку (OverlayActivity), остальные хосты — MainActivity (expo-router).
// Expo вешает на MainActivity голый <data scheme="scry"/>: он совпал бы с xray и дал бы системный выбор из двух Activity.
const { withAndroidManifest } = require('expo/config-plugins')

const HOSTS = ['incident', 'drill', 'receipt', 'sign', 'exit']

module.exports = (config) =>
  withAndroidManifest(config, (c) => {
    const main = c.modResults.manifest.application?.[0].activity?.find((a) => a.$['android:name'] === '.MainActivity')
    for (const f of main?.['intent-filter'] ?? []) {
      if (!f.data?.some((d) => d.$['android:scheme'] === 'scry')) continue
      f.data = f.data.flatMap((d) =>
        d.$['android:scheme'] === 'scry' ? HOSTS.map((h) => ({ $: { 'android:scheme': 'scry', 'android:host': h } })) : [d],
      )
    }
    return c
  })
