// Тесты не зависят от локали машины: ICU читает её при старте, process.env не поможет (i18n/index.ts выбирает язык по Intl).
const orig = Intl.DateTimeFormat.prototype.resolvedOptions;
Intl.DateTimeFormat.prototype.resolvedOptions = function (this: Intl.DateTimeFormat) {
  return { ...orig.call(this), locale: 'en-US' };
};
