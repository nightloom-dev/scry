import { Stack } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { ComputedBySCRY, CoinGeckoAttribution } from '@/lib/attribution';
import { CallBadge, DevnetBadge, GuardBadge, PriceCheckBadge, ScoreMark, TokenStatusBadge, VerdictBadge } from '@/lib/ui/badge';
import { t } from '@/lib/i18n';
import { Button, HoldButton } from '@/lib/ui/button';
import { Chip, Segmented, Slider, Switch } from '@/lib/ui/controls';
import { FactList, FactRow } from '@/lib/ui/fact-row';
import { Blink, ScanLine } from '@/lib/ui/motion';
import { BackHeader, PageHeader } from '@/lib/ui/page-header';
import { EmptyState, ErrorState, NoticeBanner } from '@/lib/ui/states';
import { TabBar } from '@/lib/ui/tab-bar';
import { Text } from '@/lib/ui/text';
import { color, font, space, type TextVariant } from '@/lib/ui/tokens';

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

const noop = () => undefined;
const tabs = { index: 0, routes: ['scan', 'shields', 'discover', 'history', 'settings'].map((name) => ({ key: name, name })) };
const tabEmitter = { emit: () => ({ defaultPrevented: false }) };

export default function DesignScreen() {
  const [amount, setAmount] = useState(25);
  const [mode, setMode] = useState('normal');
  const [threshold, setThreshold] = useState(35);
  const [bubble, setBubble] = useState(true);
  const [chip, setChip] = useState(0);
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

      <Section title="Fact row with source">
        <FactList>
          <FactRow label="Locked" source="Source: CoinGecko token info and pool history. Updated 4 s ago." value="87%" />
          <FactRow label="Earlier tokens" source="Source: CoinGecko token info and pool history. Updated 4 s ago." tone="caution" value="2, one rugged" />
        </FactList>
      </Section>

      <Section title="Buttons">
        <Button label="Primary" onPress={noop} />
        <Button label="Secondary" onPress={noop} variant="secondary" />
        <Button danger label="Danger" onPress={noop} variant="secondary" />
        <Button disabled label="Disabled" />
        <HoldButton onConfirm={noop} />
        <Row gap={space[4]}>
          <Button label="Small" onPress={noop} small variant="secondary" />
          <Button label="Text button" onPress={noop} variant="text" />
          <Button danger label="Buy anyway…" onPress={noop} variant="text" />
        </Row>
      </Section>

      <Section title="Amount presets · segmented">
        <Segmented label="Amount" onChange={setAmount} options={[10, 25, 50].map((v) => ({ value: v, label: `$${v}` }))} value={amount} />
        <Segmented label="Sensitivity" onChange={setMode} options={['quiet', 'normal', 'combat'].map((v) => ({ value: v, label: v[0]!.toUpperCase() + v.slice(1) }))} value={mode} />
      </Section>

      <Section title="Slider">
        <Slider label="Threshold" max={60} min={15} onChange={setThreshold} value={threshold} />
      </Section>

      <Section title="Switch">
        <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[4], minHeight: 60, paddingVertical: space[2] }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: font.semibold }}>Bubble</Text>
            <Text tone="inkMuted" variant="bodySm">Pinned tokens float over other apps.</Text>
          </View>
          <Switch label="Bubble" onChange={setBubble} value={bubble} />
        </View>
      </Section>

      <Section title="Chips">
        <Row>
          {['Fresh graduates', 'LP dumps (1h)', 'Stocks'].map((l, i) => (
            <Chip key={l} label={l} on={chip === i} onPress={() => setChip(i)} />
          ))}
        </Row>
      </Section>

      <Section title="Tab bar">
        <View style={{ marginHorizontal: -space[6] }}>
          <TabBar descriptors={{}} emitter={tabEmitter as never} insets={{ bottom: 0, left: 0, right: 0, top: 0 }} navigateToTab={noop} state={tabs as never} />
        </View>
      </Section>

      <Section title="Page header">
        <PageHeader status={t('ui.monitoring_on')} title="Shields" />
        <BackHeader label="X-Ray" onBack={noop} />
      </Section>

      <Section title="Permission banner">
        <NoticeBanner action={{ label: 'Fix', onPress: noop }} text="Full-screen alerts are off. Red Phone cannot ring." />
      </Section>

      <Section title="Empty state">
        <EmptyState action={{ label: 'Open sandbox', onPress: noop }} body="Scan an address from any app and it shows up here." title="No checks yet." />
      </Section>

      <Section title="Error state">
        <ErrorState body="Your positions are still monitored. Prices here may be old." onRetry={noop} title="CoinGecko did not answer." />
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
            <ScanLine seconds={1.8} />
          </View>
        </Row>
      </Section>
    </ScrollView>
  );
}
