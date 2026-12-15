// Tests do not depend on the machine locale: ICU reads it at startup, so process.env does not help (i18n/index.ts picks the language from Intl).
const orig = Intl.DateTimeFormat.prototype.resolvedOptions;
Intl.DateTimeFormat.prototype.resolvedOptions = function (this: Intl.DateTimeFormat) {
  return { ...orig.call(this), locale: 'en-US' };
};
