/* eslint-disable @typescript-eslint/no-require-imports, no-undef -- CJS config plugin Expo */
// The plugin must come before expo-dev-client in app.json plugins (mods run in reverse order; otherwise exp+scry lands in the host filter).
// scry://xray/* opens the sheet (OverlayActivity), other hosts go to MainActivity (expo-router).
// Expo puts a bare <data scheme="scry"/> on MainActivity: it would match xray and show a system chooser of two Activities.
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

// Idempotent: strip scry-data from the filters (exp+scry stays there without hosts, since schemes x hosts would multiply
// and break exp+scry://expo-development-client), then add one separate scry x HOSTS filter.
const withIntentFilters = (config) =>
  withAndroidManifest(config, (c) => {
    const main = c.modResults.manifest.application?.[0].activity?.find((a) => a.$['android:name'] === '.MainActivity')
    if (!main) return c
    const filters = main['intent-filter'] ?? []
    for (const f of filters) if (f.data?.some(isScry)) f.data = f.data.filter((d) => !isScry(d))
    main['intent-filter'] = [...filters.filter((f) => !f.data || f.data.length > 0), filterOf()]
    return c
  })

// FCM: google-services.json is supplied by a human (not in git). If the file is missing, googleServicesFile is not set and FCM is off.
// The rest (classpath, apply plugin, json copy) is done by the built-in Expo mod android.googleServicesFile.
const withGoogleServices = (config) =>
  fs.existsSync(path.join(__dirname, '../../google-services.json'))
    ? { ...config, android: { ...config.android, googleServicesFile: './google-services.json' } }
    : config

module.exports = (config) => withGoogleServices(withIntentFilters(config))
