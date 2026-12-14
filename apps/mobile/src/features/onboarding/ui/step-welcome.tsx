import { useRouter, type Href } from 'expo-router'
import { useCallback, useState } from 'react'
import { TextInput, useWindowDimensions, View } from 'react-native'

import { markOnboardingDone } from '@/features/onboarding/data-access/onboarding-flag'
import { GestureLoop } from '@/features/onboarding/ui/gesture-loop'
import { OnboardingFrame, StepHeader } from '@/features/onboarding/ui/onboarding-frame'
import { Ticks, Wordmark } from '@/features/onboarding/ui/wordmark'
import { entityHref } from '@/features/onboarding/util/onboarding'
import { t } from '@/lib/i18n'
import { VerdictBadge } from '@/lib/ui/badge'
import { Button } from '@/lib/ui/button'
import { Icon } from '@/lib/ui/icons'
import { Text } from '@/lib/ui/text'
import { color, radius, space, typography } from '@/lib/ui/tokens'

/** Шаг 1 (макет Wordmark): ценность, поле «адрес или тикер», Sandbox и Judge mode. Без кошелька и разрешений. */
export function StepWelcome({ onNext }: { onNext: () => void }) {
  const router = useRouter()
  const [text, setText] = useState('')
  const [invalid, setInvalid] = useState(false)
  const [settled, setSettled] = useState(false)
  const onSettled = useCallback(() => setSettled(true), [])
  // Низкий экран (эмулятор e2e 320x640): без декора, иначе Sandbox/Judge уходят под футер.
  const compact = useWindowDimensions().height < 700
  const go = (href: string) => {
    markOnboardingDone()
    router.push(href as Href)
  }
  const open = () => {
    const href = entityHref(text)
    setInvalid(!href)
    if (href) go(href)
  }

  return (
    <OnboardingFrame
      footer={
        <View>
          {text.trim() ? (
            <View style={{ marginBottom: space[2] }}>
              <Button label={t('onboarding.entity.open')} onPress={open} testID="onboarding-open-xray" variant="secondary" />
            </View>
          ) : null}
          <Button label={t('onboarding.sandbox')} onPress={() => go('/sandbox')} testID="onboarding-sandbox" />
          <View style={{ marginTop: space[2] }}>
            <Button label={t('onboarding.continue')} onPress={onNext} testID="onboarding-next" variant="secondary" />
          </View>
        </View>
      }
      header={<StepHeader bar={false} step={1} />}
    >
      <Wordmark compact={compact} onSettled={onSettled} />
      {compact ? null : <Ticks />}
      <Text accessibilityRole="header" style={{ marginTop: 28 }} variant="title">{t('onboarding.step1.title')}</Text>
      {compact ? null : <View style={{ height: 136, marginTop: space[4] }}>{settled ? <GestureLoop /> : null}</View>}
      <Text style={{ marginTop: space[6] }} tone="inkFaint" variant="label">{t('onboarding.try_it')}</Text>
      <View style={{ marginTop: space[2] }}>
        <View pointerEvents="none" style={{ left: 14, position: 'absolute', top: 14, zIndex: 1 }}>
          <Icon name="search" tone="inkFaint" />
        </View>
        <TextInput
          accessibilityLabel={t('onboarding.entity.label')}
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={(v) => {
            setText(v)
            setInvalid(false)
          }}
          onSubmitEditing={open}
          placeholder={t('onboarding.entity.label')}
          placeholderTextColor={color.inkFaint}
          returnKeyType="go"
          style={{ ...typography.body, backgroundColor: color.bg200, borderColor: color.lineStrong, borderRadius: radius.md, borderWidth: 1, color: color.ink, height: 48, paddingHorizontal: 14, paddingLeft: 46, paddingVertical: 0 }}
          testID="onboarding-entity"
          value={text}
        />
      </View>
      {invalid ? <Text style={{ marginTop: space[2] }} tone="danger" variant="bodySm">{t('onboarding.entity.invalid')}</Text> : null}
      {compact ? null : (
        <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[2], marginTop: space[4] }}>
          <VerdictBadge level="CLEAN" />
          <VerdictBadge level="CAUTION" />
          <VerdictBadge level="DANGER" />
        </View>
      )}
      <View style={{ marginTop: space[6] }}>
        <Button label={t('onboarding.judge')} onPress={() => go('/judge')} testID="onboarding-judge" variant="secondary" />
      </View>
      {compact ? null : <Text style={{ marginTop: space[3] }} tone="inkMuted" variant="bodySm">{t('onboarding.step1.desc')}</Text>}
    </OnboardingFrame>
  )
}
