import { Stack } from 'expo-router';
import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';

import { DevnetBadge } from '@/features/shell/ui/network-badge';
import { ComputedBySCRY, CoinGeckoAttribution } from '@/lib/attribution';
import { CallBadge, GuardBadge, PriceCheckBadge, ScoreMark, TokenStatusBadge, VerdictBadge } from '@/lib/ui/badge';
import { Blink, ScanLine } from '@/lib/ui/motion';
import { Text } from '@/lib/ui/text';
import { color, space, type TextVariant } from '@/lib/ui/tokens';

// Витрина дизайн-системы v2 (deep link scry://design, ссылок из UI нет). Раскладка — Components.dc.html;
// по ней лид снимает скриншот в e2e CI. Заголовки секций — служебные, не часть продукта (без i18n).
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={{ marginTop: space[8] }}>
      <View style={{ borderBottomColor: color.line, borderBottomWidth: 1, paddingBottom: space[2] }}>
        <Text variant="label">{title}</Text>
      </View>
      <View style={{ gap: space[2], marginTop: space[4] }}>{children}</View>
    </View>
  );
}

const Row = ({ children, gap = space[2] }: { children: ReactNode; gap?: number }) => (
  <View style={{ alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap }}>{children}</View>
);

const TYPES: TextVariant[] = ['hero', 'title', 'heading', 'body', 'bodySm', 'score', 'data', 'label'];

export default function DesignScreen() {
  return (
    <ScrollView style={{ backgroundColor: color.bg000, flex: 1 }} contentContainerStyle={{ padding: space[6], paddingBottom: space[12] }}>
      <Stack.Screen options={{ headerShown: false }} />
      <Text variant="title">Components</Text>

      <Section title="CoinGecko attribution · inline, badge, footer">
        <Row>
          <CoinGeckoAttribution />
          <CoinGeckoAttribution variant="badge" />
        </Row>
        <CoinGeckoAttribution variant="footer" />
      </Section>

      <Section title="Computed by SCRY plaque · DEVNET badge">
        <Row>
          <ComputedBySCRY />
          <DevnetBadge />
        </Row>
      </Section>

      <Section title="Verdict">
        <Row>
          <VerdictBadge level="CLEAN" />
          <VerdictBadge level="CAUTION" />
          <VerdictBadge level="DANGER" />
        </Row>
        <Row gap={space[6]}>
          <ScoreMark level="CLEAN" score={92} />
          <ScoreMark level="CAUTION" score={54} />
          <ScoreMark level="DANGER" score={8} />
        </Row>
      </Section>

      <Section title="Guard status">
        <Row>
          <GuardBadge status="ARMED" />
          <GuardBadge status="NEEDS_RESIGN" />
          <GuardBadge status="CALL_ONLY" />
          <GuardBadge status="EXECUTED" />
          <GuardBadge status="CANCELLED" />
        </Row>
      </Section>

      <Section title="Price check">
        <Row>
          <PriceCheckBadge check="OK" />
          <PriceCheckBadge check="WARN" />
          <PriceCheckBadge check="BLOCK" />
        </Row>
      </Section>

      <Section title="Call status">
        <Row>
          <CallBadge status="RINGING" />
          <CallBadge status="ANSWERED" />
          <CallBadge status="DECLINED" />
          <CallBadge status="MISSED" />
        </Row>
      </Section>

      <Section title="Token status">
        <Row>
          <TokenStatusBadge status="ORIGINAL" />
          <TokenStatusBadge status="CLONE" />
          <TokenStatusBadge status="RWA" />
          <TokenStatusBadge status="LAUNCHPAD" />
          <TokenStatusBadge status="GRADUATED" />
        </Row>
      </Section>

      <Section title="Type">
        {TYPES.map((v) => (
          <Text key={v} variant={v}>
            {v === 'score' ? '92' : v === 'hero' ? 'Hero' : v}
          </Text>
        ))}
      </Section>

      <Section title="Motion · Blink, ScanLine">
        <Row gap={space[4]}>
          <Blink>
            <View style={{ backgroundColor: color.clean, borderRadius: 5, height: 10, width: 10 }} />
          </Blink>
          <View style={{ backgroundColor: color.bg100, height: 64, overflow: 'hidden', width: 120 }}>
            <ScanLine seconds={1.6} />
          </View>
          <View style={{ backgroundColor: color.bg100, height: 64, overflow: 'hidden', width: 120 }}>
            <ScanLine seconds={1.8} tone="caution" />
          </View>
        </Row>
      </Section>
    </ScrollView>
  );
}
