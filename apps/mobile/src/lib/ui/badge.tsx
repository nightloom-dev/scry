import type { GuardStatus, Incident, Level, TokenStatus } from '@scry/shared';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { t } from '../i18n';

import { type BadgeView, CALL_BADGE, CHECKING_BADGE, type CallStatus, CHECK_BADGE, GUARD_BADGE, INCIDENT_BADGE, type PriceCheck, type Shape, tokenBadge, verdictBadge } from './badge-view';
import { Text } from './text';
import { color, radius, space } from './tokens';

type Tone = keyof typeof color;

/** Иконка 10x10 из макета: цвет дублируется формой (§11.5). */
export function Glyph({ shape, size = 10, tone }: { shape: Shape; size?: number; tone: Tone }) {
  const c = color[tone];
  return (
    <Svg accessibilityElementsHidden height={size} importantForAccessibility="no-hide-descendants" viewBox="0 0 10 10" width={size}>
      {shape === 'circle' ? <Circle cx={5} cy={5} fill={c} r={5} /> : null}
      {shape === 'triangle' ? <Path d="M5 0l5 10H0z" fill={c} /> : null}
      {shape === 'square' ? <Rect fill={c} height={10} width={10} /> : null}
      {shape === 'diamond' ? <Path d="M5 0l5 5-5 5-5-5z" fill={c} /> : null}
      {shape === 'ring' ? <Circle cx={5} cy={5} fill="none" r={4} stroke={c} strokeWidth={2} /> : null}
      {shape === 'cross' ? <Path d="M1.5 1.5l7 7M8.5 1.5l-7 7" fill="none" stroke={c} strokeWidth={2} /> : null}
    </Svg>
  );
}

/** Бейдж с заливкой: иконка + слово mono label. */
function FilledBadge({ view, testID }: { view: BadgeView; testID?: string }) {
  const label = t(view.labelKey);
  return (
    <View
      accessibilityLabel={label}
      accessible
      style={{ alignSelf: 'flex-start', alignItems: 'center', backgroundColor: color[view.bg], borderRadius: radius.sm, flexDirection: 'row', gap: space[2], paddingHorizontal: space[2], paddingVertical: space[1] }}
      testID={testID}
    >
      <Glyph shape={view.shape} tone={view.fg} />
      <Text tone={view.fg} variant="label">{label}</Text>
    </View>
  );
}

/** Бейдж с рамкой, без заливки (атрибуция, DEVNET, статус токена). */
export function OutlineBadge({ borderTone = 'line', children, testID }: { borderTone?: Tone; children: ReactNode; testID?: string }) {
  return (
    <View style={{ alignSelf: 'flex-start', borderColor: color[borderTone], borderRadius: radius.sm, borderWidth: 1, paddingHorizontal: 7, paddingVertical: 3 }} testID={testID}>
      {children}
    </View>
  );
}

/** Вердикт §11.5: CLEAN/CAUTION/DANGER; null -> «Unrated». */
export const VerdictBadge = ({ level, checking = false }: { level: Level | null | undefined; checking?: boolean }) => <FilledBadge view={checking ? CHECKING_BADGE : verdictBadge(level)} />;
export const GuardBadge = ({ status }: { status: GuardStatus }) => <FilledBadge view={GUARD_BADGE[status]} />;
export const IncidentStatusBadge = ({ status }: { status: Incident['status'] }) => <FilledBadge view={INCIDENT_BADGE[status]} />;
export const PriceCheckBadge = ({ check }: { check: PriceCheck }) => <FilledBadge view={CHECK_BADGE[check]} />;
export const CallBadge = ({ status }: { status: CallStatus }) => <FilledBadge view={CALL_BADGE[status]} />;

/** Статус токена; UNKNOWN — ничего. */
export function TokenStatusBadge({ status }: { status: TokenStatus | null | undefined }) {
  const v = tokenBadge(status);
  if (!v) return null;
  return (
    <OutlineBadge borderTone="lineStrong">
      <Text tone={v.fg} variant="label">{t(v.labelKey)}</Text>
    </OutlineBadge>
  );
}

/** Вердикт со счётом: иконка + число mono. */
export function ScoreMark({ level, score }: { level: Level; score: number }) {
  const v = verdictBadge(level);
  return (
    <View accessibilityLabel={t('badge.score_label', { level: t(v.labelKey), score })} accessible style={{ alignItems: 'center', flexDirection: 'row', gap: space[2] }}>
      <Glyph shape={v.shape} tone={v.fg} />
      <Text variant="data">{`${score}/100`}</Text>
    </View>
  );
}

/** Плашка DEVNET (§3.4). */
export function DevnetBadge() {
  return (
    <OutlineBadge borderTone="lineStrong">
      <Text variant="label">{t('network.devnet_badge')}</Text>
    </OutlineBadge>
  );
}
